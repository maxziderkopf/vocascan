/**
 * Übersicht aller Lernsets, gruppiert nach Ordnern.
 *
 * Ordner beantworten die Frage "wofür lerne ich das?" (z. B. "Englisch
 * Klassenarbeit 12.03."), der Sprachfilter die Frage "welche Sprache?".
 * Beides zusammen macht auch bei vielen Lernsets schnell auffindbar,
 * was man gerade braucht.
 */
import { useMemo, useState } from 'react';
import type { Folder, LangCode, VocabSet } from '../types';
import {
  createFolder,
  removeFolder,
  renameFolder,
  useStore,
} from '../lib/store';
import { summarize } from '../srs/scheduler';
import { langFlag, langLabel } from '../ocr/languages';
import { EmptyState, ProgressBar, TopBar } from '../components/ui';
import type { Screen } from '../App';

export function Sets({ go }: { go: (screen: Screen) => void }) {
  const { sets, cards, folders } = useStore();
  const [langFilter, setLangFilter] = useState<LangCode | 'all'>('all');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [editingFolder, setEditingFolder] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  /** Alle Sprachen, die tatsächlich vorkommen – nur die zeigen wir als Filter an. */
  const availableLangs = useMemo(() => {
    const codes = new Set<LangCode>();
    for (const set of sets) {
      if (set.srcLang !== 'unknown') codes.add(set.srcLang);
      if (set.dstLang !== 'unknown') codes.add(set.dstLang);
    }
    return [...codes];
  }, [sets]);

  const filteredSets = useMemo(
    () =>
      langFilter === 'all'
        ? sets
        : sets.filter((s) => s.srcLang === langFilter || s.dstLang === langFilter),
    [sets, langFilter],
  );

  /** Gruppen in Anzeigereihenfolge: erst die Ordner, dann alles Unsortierte. */
  const groups = useMemo(() => {
    const result: { folder: Folder | null; sets: VocabSet[] }[] = [];
    for (const folder of folders) {
      result.push({ folder, sets: filteredSets.filter((s) => s.folderId === folder.id) });
    }
    const loose = filteredSets.filter((s) => !s.folderId || !folders.some((f) => f.id === s.folderId));
    if (loose.length > 0) result.push({ folder: null, sets: loose });
    return result;
  }, [folders, filteredSets]);

  async function handleCreateFolder() {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    await createFolder(trimmed);
    setNewFolderName('');
    setCreatingFolder(false);
  }

  async function handleRename(folderId: string) {
    await renameFolder(folderId, editName);
    setEditingFolder(null);
  }

  return (
    <>
      <TopBar
        title="Meine Lernsets"
        onBack={() => go({ name: 'home' })}
        action={
          <button className="icon-btn" aria-label="Neues Set scannen" onClick={() => go({ name: 'scan' })}>
            ＋
          </button>
        }
      />
      <div className="screen">
        {sets.length === 0 ? (
          <EmptyState
            icon="📚"
            title="Noch keine Lernsets"
            text="Fotografiere deine erste Vokabelliste – daraus wird automatisch ein Lernset."
            action={
              <button className="btn" onClick={() => go({ name: 'scan' })}>
                📷 Vokabeln scannen
              </button>
            }
          />
        ) : (
          <>
            {/* Sprachfilter */}
            {availableLangs.length > 1 && (
              <div className="chip-row">
                <button
                  className={`chip ${langFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setLangFilter('all')}
                >
                  Alle Sprachen
                </button>
                {availableLangs.map((code) => (
                  <button
                    key={code}
                    className={`chip ${langFilter === code ? 'active' : ''}`}
                    onClick={() => setLangFilter(code)}
                  >
                    {langFlag(code)} {langLabel(code)}
                  </button>
                ))}
              </div>
            )}

            {/* Ordner anlegen */}
            {creatingFolder ? (
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input"
                  autoFocus
                  value={newFolderName}
                  placeholder="Ordnername, z. B. Spanisch Test"
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCreateFolder();
                    if (e.key === 'Escape') setCreatingFolder(false);
                  }}
                />
                <button
                  className="btn small"
                  disabled={!newFolderName.trim()}
                  onClick={() => void handleCreateFolder()}
                >
                  Anlegen
                </button>
              </div>
            ) : (
              <button className="btn ghost" onClick={() => setCreatingFolder(true)}>
                📁 Neuen Ordner anlegen
              </button>
            )}

            {filteredSets.length === 0 ? (
              <EmptyState
                icon="🔍"
                title="Nichts gefunden"
                text="Für diese Sprache gibt es noch kein Lernset."
              />
            ) : (
              groups.map(({ folder, sets: groupSets }) => (
                <section key={folder?.id ?? 'lose'}>
                  <div className="folder-head">
                    {folder ? (
                      <>
                        <span className="folder-dot" style={{ background: folder.color }} />
                        {editingFolder === folder.id ? (
                          <input
                            className="input"
                            autoFocus
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            onBlur={() => void handleRename(folder.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleRename(folder.id);
                              if (e.key === 'Escape') setEditingFolder(null);
                            }}
                            aria-label="Ordner umbenennen"
                          />
                        ) : (
                          <h2 style={{ flex: 1, minWidth: 0 }}>{folder.name}</h2>
                        )}
                        <span className="muted">{groupSets.length}</span>
                        {editingFolder !== folder.id && (
                          <>
                            <button
                              className="icon-btn small-icon"
                              aria-label="Ordner umbenennen"
                              onClick={() => {
                                setEditName(folder.name);
                                setEditingFolder(folder.id);
                              }}
                            >
                              ✏️
                            </button>
                            <button
                              className="icon-btn small-icon"
                              aria-label="Ordner löschen"
                              onClick={() => {
                                if (
                                  confirm(
                                    `Ordner „${folder.name}" löschen? Die Lernsets darin bleiben erhalten.`,
                                  )
                                ) {
                                  void removeFolder(folder.id);
                                }
                              }}
                            >
                              🗑
                            </button>
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="folder-dot" style={{ background: 'var(--text-dim)' }} />
                        <h2 style={{ flex: 1 }}>Nicht einsortiert</h2>
                        <span className="muted">{groupSets.length}</span>
                      </>
                    )}
                  </div>

                  {groupSets.length === 0 ? (
                    <p className="muted" style={{ padding: '4px 0 12px' }}>
                      Noch keine Lernsets in diesem Ordner.
                    </p>
                  ) : (
                    <div className="list" style={{ marginBottom: 18 }}>
                      {groupSets.map((set) => {
                        const setCards = cards.filter((c) => c.setId === set.id);
                        const progress = summarize(setCards);
                        return (
                          <button
                            key={set.id}
                            className="set-card"
                            onClick={() => go({ name: 'setDetail', setId: set.id })}
                          >
                            <div className="row" style={{ marginBottom: 6 }}>
                              <span className="name">📚 {set.name}</span>
                              <span className="badge info">
                                {langFlag(set.srcLang)} → {langFlag(set.dstLang)}
                              </span>
                            </div>
                            <p className="muted" style={{ marginBottom: 10 }}>
                              {progress.total} Vokabeln
                              {progress.dueCount > 0 && ` · ${progress.dueCount} fällig`}
                            </p>
                            <ProgressBar progress={progress} />
                            <div className="row" style={{ marginTop: 8 }}>
                              <span className="muted">
                                ✓ {progress.known} · ⚠ {progress.learning + progress.shaky} · ✗{' '}
                                {progress.difficult}
                              </span>
                              <span className="muted">{Math.round(progress.mastery * 100)} %</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              ))
            )}
          </>
        )}
      </div>
    </>
  );
}
