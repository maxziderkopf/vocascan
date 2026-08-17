/**
 * Sehr schlanker IndexedDB-Wrapper – bewusst ohne externe Bibliothek,
 * damit die App klein bleibt und komplett offline funktioniert.
 *
 * Stores:
 *   sets    -> VocabSet          (keyPath: id)
 *   cards   -> Card              (keyPath: id, Index: setId)
 *   folders -> Folder            (keyPath: id)   [seit v2]
 *   kv      -> { key, value }    (Einstellungen, Statistik)
 */
import type { Card, Folder, VocabSet } from '../types';

const DB_NAME = 'vocascan';
const DB_VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('sets')) {
        db.createObjectStore('sets', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('cards')) {
        const cards = db.createObjectStore('cards', { keyPath: 'id' });
        cards.createIndex('bySet', 'setId', { unique: false });
      }
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv', { keyPath: 'key' });
      }
      // v2: Ordner. Bestehende Lernsets bleiben unverändert und gelten als
      // "nicht einsortiert" (folderId ist dann schlicht nicht gesetzt).
      if (!db.objectStoreNames.contains('folders')) {
        db.createObjectStore('folders', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(
  store: string | string[],
  mode: IDBTransactionMode,
  run: (t: IDBTransaction) => Promise<T> | T,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        let result: T;
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
        Promise.resolve(run(t)).then(
          (r) => {
            result = r;
          },
          (err) => {
            reject(err);
            t.abort();
          },
        );
      }),
  );
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ---------- Lernsets ----------

export async function getAllSets(): Promise<VocabSet[]> {
  return tx('sets', 'readonly', (t) =>
    reqToPromise(t.objectStore('sets').getAll() as IDBRequest<VocabSet[]>),
  );
}

export async function putSet(set: VocabSet): Promise<void> {
  await tx('sets', 'readwrite', (t) => reqToPromise(t.objectStore('sets').put(set)));
}

export async function deleteSet(setId: string): Promise<void> {
  await tx(['sets', 'cards'], 'readwrite', async (t) => {
    t.objectStore('sets').delete(setId);
    const index = t.objectStore('cards').index('bySet');
    const keys = await reqToPromise(index.getAllKeys(IDBKeyRange.only(setId)));
    for (const key of keys) t.objectStore('cards').delete(key);
  });
}

// ---------- Ordner ----------

export async function getAllFolders(): Promise<Folder[]> {
  return tx('folders', 'readonly', (t) =>
    reqToPromise(t.objectStore('folders').getAll() as IDBRequest<Folder[]>),
  );
}

export async function putFolder(folder: Folder): Promise<void> {
  await tx('folders', 'readwrite', (t) => reqToPromise(t.objectStore('folders').put(folder)));
}

/**
 * Löscht einen Ordner. Die enthaltenen Lernsets bleiben erhalten und werden
 * wieder "nicht einsortiert" – ein Ordner ist nur eine Schublade, kein Besitzer.
 */
export async function deleteFolder(folderId: string): Promise<VocabSet[]> {
  return tx(['folders', 'sets'], 'readwrite', async (t) => {
    t.objectStore('folders').delete(folderId);
    const sets = await reqToPromise(t.objectStore('sets').getAll() as IDBRequest<VocabSet[]>);
    const affected = sets.filter((s) => s.folderId === folderId);
    for (const set of affected) {
      t.objectStore('sets').put({ ...set, folderId: null });
    }
    return affected.map((s) => ({ ...s, folderId: null }));
  });
}

// ---------- Karten ----------

export async function getCardsOfSet(setId: string): Promise<Card[]> {
  return tx('cards', 'readonly', (t) =>
    reqToPromise(
      t.objectStore('cards').index('bySet').getAll(IDBKeyRange.only(setId)) as IDBRequest<Card[]>,
    ),
  );
}

export async function getAllCards(): Promise<Card[]> {
  return tx('cards', 'readonly', (t) =>
    reqToPromise(t.objectStore('cards').getAll() as IDBRequest<Card[]>),
  );
}

export async function putCards(cards: Card[]): Promise<void> {
  if (cards.length === 0) return;
  await tx('cards', 'readwrite', (t) => {
    const store = t.objectStore('cards');
    for (const card of cards) store.put(card);
  });
}

export async function deleteCards(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx('cards', 'readwrite', (t) => {
    const store = t.objectStore('cards');
    for (const id of ids) store.delete(id);
  });
}

// ---------- Key/Value ----------

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const row = await tx('kv', 'readonly', (t) =>
    reqToPromise(t.objectStore('kv').get(key) as IDBRequest<{ key: string; value: T } | undefined>),
  );
  return row?.value;
}

export async function kvSet<T>(key: string, value: T): Promise<void> {
  await tx('kv', 'readwrite', (t) => reqToPromise(t.objectStore('kv').put({ key, value })));
}
