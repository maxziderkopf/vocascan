/**
 * Zentraler App-Zustand.
 *
 * Bewusst ohne State-Management-Bibliothek: ein In-Memory-Abbild der Datenbank,
 * Mutationen schreiben in IndexedDB und benachrichtigen die React-Komponenten
 * über useSyncExternalStore. Dadurch ist die App auch offline sofort bedienbar.
 */
import { useSyncExternalStore } from 'react';
import type { Card, DraftEntry, Folder, GlobalStats, LangCode, Settings, VocabSet } from '../types';
import * as db from './db';
import { todayKey, daysBetween, uid } from './util';
import { newCardDefaults } from '../srs/scheduler';

interface AppState {
  ready: boolean;
  sets: VocabSet[];
  cards: Card[];
  folders: Folder[];
  settings: Settings;
  stats: GlobalStats;
}

export const DEFAULT_SETTINGS: Settings = {
  ocrLangs: ['deu', 'eng'],
  aiProvider: 'off',
  aiApiKey: '',
  aiModel: 'claude-opus-5',
  newPerSession: 12,
  sessionSize: 20,
  lenientAnswers: true,
  ignoreColoredText: true,
  thoroughScan: true,
};

/** Farbauswahl für neue Ordner – wird der Reihe nach vergeben. */
export const FOLDER_COLORS = [
  '#4f46e5',
  '#0ea5e9',
  '#15a05a',
  '#d97706',
  '#dc2626',
  '#9333ea',
  '#0d9488',
  '#db2777',
];

const DEFAULT_STATS: GlobalStats = {
  streak: 0,
  bestStreak: 0,
  totalAnswers: 0,
  totalCorrect: 0,
  totalStudyMs: 0,
  daily: {},
};

let state: AppState = {
  ready: false,
  sets: [],
  cards: [],
  folders: [],
  settings: DEFAULT_SETTINGS,
  stats: DEFAULT_STATS,
};

const listeners = new Set<() => void>();

function setState(patch: Partial<AppState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): AppState {
  return state;
}

export function useStore(): AppState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

// ------------------------------------------------------------------ Laden

let initPromise: Promise<void> | null = null;

export function initStore(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const [sets, cards, folders, settings, stats] = await Promise.all([
      db.getAllSets(),
      db.getAllCards(),
      db.getAllFolders(),
      db.kvGet<Settings>('settings'),
      db.kvGet<GlobalStats>('stats'),
    ]);
    setState({
      ready: true,
      sets: sets.sort((a, b) => b.updatedAt - a.updatedAt),
      cards,
      folders: folders.sort((a, b) => a.createdAt - b.createdAt),
      settings: { ...DEFAULT_SETTINGS, ...(settings ?? {}) },
      stats: { ...DEFAULT_STATS, ...(stats ?? {}) },
    });
  })();
  return initPromise;
}

// -------------------------------------------------------------- Selektoren

export function cardsOfSet(setId: string): Card[] {
  return state.cards.filter((c) => c.setId === setId);
}

export function getSet(setId: string): VocabSet | undefined {
  return state.sets.find((s) => s.id === setId);
}

export function getFolder(folderId: string | null | undefined): Folder | undefined {
  if (!folderId) return undefined;
  return state.folders.find((f) => f.id === folderId);
}

// ------------------------------------------------------------------ Ordner

export async function createFolder(name: string): Promise<Folder> {
  const folder: Folder = {
    id: uid('f'),
    name: name.trim() || 'Neuer Ordner',
    color: FOLDER_COLORS[state.folders.length % FOLDER_COLORS.length],
    createdAt: Date.now(),
  };
  await db.putFolder(folder);
  setState({ folders: [...state.folders, folder] });
  return folder;
}

export async function renameFolder(folderId: string, name: string): Promise<void> {
  const folder = getFolder(folderId);
  if (!folder) return;
  const updated = { ...folder, name: name.trim() || folder.name };
  await db.putFolder(updated);
  setState({ folders: state.folders.map((f) => (f.id === folderId ? updated : f)) });
}

export async function setFolderColor(folderId: string, color: string): Promise<void> {
  const folder = getFolder(folderId);
  if (!folder) return;
  const updated = { ...folder, color };
  await db.putFolder(updated);
  setState({ folders: state.folders.map((f) => (f.id === folderId ? updated : f)) });
}

/** Löscht den Ordner – die Lernsets darin bleiben erhalten. */
export async function removeFolder(folderId: string): Promise<void> {
  const freed = await db.deleteFolder(folderId);
  const freedIds = new Set(freed.map((s) => s.id));
  setState({
    folders: state.folders.filter((f) => f.id !== folderId),
    sets: state.sets.map((s) => (freedIds.has(s.id) ? { ...s, folderId: null } : s)),
  });
}

/** Verschiebt ein Lernset in einen Ordner (oder mit `null` wieder heraus). */
export async function moveSetToFolder(setId: string, folderId: string | null): Promise<void> {
  const set = getSet(setId);
  if (!set) return;
  const updated = { ...set, folderId, updatedAt: Date.now() };
  await db.putSet(updated);
  setState({ sets: state.sets.map((s) => (s.id === setId ? updated : s)) });
}

// -------------------------------------------------------------- Mutationen

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  const settings = { ...state.settings, ...patch };
  setState({ settings });
  await db.kvSet('settings', settings);
}

/** Erzeugt aus den geprüften Scan-Einträgen ein neues Lernset. */
export async function createSetFromEntries(options: {
  name: string;
  srcLang: LangCode;
  dstLang: LangCode;
  entries: DraftEntry[];
  folderId?: string | null;
}): Promise<VocabSet> {
  const now = Date.now();
  const set: VocabSet = {
    id: uid('s'),
    name: options.name.trim() || 'Neues Lernset',
    srcLang: options.srcLang,
    dstLang: options.dstLang,
    createdAt: now,
    updatedAt: now,
    studyMs: 0,
    sessions: 0,
    folderId: options.folderId ?? null,
  };
  const cards: Card[] = options.entries.map((entry) => ({
    id: uid('c'),
    setId: set.id,
    term: entry.term,
    translation: entry.translation,
    note: entry.note,
    createdAt: now,
    ...newCardDefaults(),
  }));

  await db.putSet(set);
  await db.putCards(cards);
  setState({ sets: [set, ...state.sets], cards: [...state.cards, ...cards] });
  return set;
}

/** Fügt einem bestehenden Set weitere Vokabeln hinzu (zweites Foto). */
export async function addEntriesToSet(setId: string, entries: DraftEntry[]): Promise<number> {
  const set = getSet(setId);
  if (!set) return 0;
  const now = Date.now();

  const existing = new Set(
    cardsOfSet(setId).map((c) => `${c.term.toLowerCase()}→${c.translation.toLowerCase()}`),
  );
  const fresh = entries.filter(
    (e) => !existing.has(`${e.term.toLowerCase()}→${e.translation.toLowerCase()}`),
  );

  const cards: Card[] = fresh.map((entry) => ({
    id: uid('c'),
    setId,
    term: entry.term,
    translation: entry.translation,
    note: entry.note,
    createdAt: now,
    ...newCardDefaults(),
  }));

  const updatedSet = { ...set, updatedAt: now };
  await db.putCards(cards);
  await db.putSet(updatedSet);
  setState({
    cards: [...state.cards, ...cards],
    sets: state.sets.map((s) => (s.id === setId ? updatedSet : s)),
  });
  return cards.length;
}

export async function renameSet(setId: string, name: string): Promise<void> {
  const set = getSet(setId);
  if (!set) return;
  const updated = { ...set, name: name.trim() || set.name, updatedAt: Date.now() };
  await db.putSet(updated);
  setState({ sets: state.sets.map((s) => (s.id === setId ? updated : s)) });
}

export async function updateSetLanguages(
  setId: string,
  srcLang: LangCode,
  dstLang: LangCode,
): Promise<void> {
  const set = getSet(setId);
  if (!set) return;
  const updated = { ...set, srcLang, dstLang, updatedAt: Date.now() };
  await db.putSet(updated);
  setState({ sets: state.sets.map((s) => (s.id === setId ? updated : s)) });
}

export async function removeSet(setId: string): Promise<void> {
  await db.deleteSet(setId);
  setState({
    sets: state.sets.filter((s) => s.id !== setId),
    cards: state.cards.filter((c) => c.setId !== setId),
  });
}

export async function saveCard(card: Card): Promise<void> {
  await db.putCards([card]);
  setState({ cards: state.cards.map((c) => (c.id === card.id ? card : c)) });
}

export async function saveCards(cards: Card[]): Promise<void> {
  if (cards.length === 0) return;
  await db.putCards(cards);
  const byId = new Map(cards.map((c) => [c.id, c]));
  setState({ cards: state.cards.map((c) => byId.get(c.id) ?? c) });
}

export async function removeCard(cardId: string): Promise<void> {
  await db.deleteCards([cardId]);
  setState({ cards: state.cards.filter((c) => c.id !== cardId) });
}

export async function addManualCard(
  setId: string,
  term: string,
  translation: string,
): Promise<void> {
  const card: Card = {
    id: uid('c'),
    setId,
    term: term.trim(),
    translation: translation.trim(),
    createdAt: Date.now(),
    ...newCardDefaults(),
  };
  await db.putCards([card]);
  setState({ cards: [...state.cards, card] });
}

/** Lernfortschritt einer beendeten Runde festhalten (Zeit, Streak, Trefferquote). */
export async function recordSession(options: {
  setId: string;
  durationMs: number;
  answers: number;
  correct: number;
}): Promise<void> {
  const today = todayKey();
  const stats = { ...state.stats, daily: { ...state.stats.daily } };

  stats.totalAnswers += options.answers;
  stats.totalCorrect += options.correct;
  stats.totalStudyMs += options.durationMs;
  stats.daily[today] = (stats.daily[today] ?? 0) + options.durationMs;

  if (stats.lastStudyDay !== today) {
    const gap = stats.lastStudyDay ? daysBetween(stats.lastStudyDay, today) : Infinity;
    stats.streak = gap === 1 ? stats.streak + 1 : 1;
    stats.lastStudyDay = today;
    stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
  }

  const set = getSet(options.setId);
  const updatedSet = set
    ? {
        ...set,
        studyMs: set.studyMs + options.durationMs,
        sessions: set.sessions + 1,
        updatedAt: Date.now(),
      }
    : undefined;

  await db.kvSet('stats', stats);
  if (updatedSet) await db.putSet(updatedSet);

  setState({
    stats,
    sets: updatedSet ? state.sets.map((s) => (s.id === updatedSet.id ? updatedSet : s)) : state.sets,
  });
}

/** Alle SRS-Daten eines Sets zurücksetzen ("von vorne lernen"). */
export async function resetSetProgress(setId: string): Promise<void> {
  const updated = cardsOfSet(setId).map((c) => ({
    ...c,
    ...newCardDefaults(),
    lastSeenAt: undefined,
  }));
  await saveCards(updated);
}
