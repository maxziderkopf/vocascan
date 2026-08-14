/** Kleine Helfer, die überall gebraucht werden. */

export function uid(prefix = ''): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}${Date.now().toString(36)}${rand}`;
}

export function todayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

export function daysBetween(aKey: string, bKey: string): number {
  const a = new Date(`${aKey}T00:00:00`);
  const b = new Date(`${bKey}T00:00:00`);
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export function formatDuration(ms: number): string {
  const totalMin = Math.round(ms / 60000);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Fisher-Yates, damit die Reihenfolge in Quiz und Antwortoptionen wirklich zufällig ist. */
export function shuffle<T>(items: T[]): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Normalisiert eine Antwort für den Vergleich:
 * Kleinschreibung, Akzente weg, Artikel weg, Mehrfach-Leerzeichen weg.
 */
export function normalizeAnswer(value: string, lenient: boolean): string {
  let s = value.trim().replace(/\s+/g, ' ');
  if (!lenient) return s;
  s = s.toLowerCase();
  s = s.normalize('NFD').replace(/\p{M}/gu, ''); // kombinierende Akzente entfernen
  s = s.replace(/[.,;:!?"'´`]+$/g, '');
  // Führende Artikel und Infinitivmarker sind für die Abfrage nicht entscheidend.
  s = s.replace(
    /^(der|die|das|den|dem|ein|eine|the|a|an|to|el|la|los|las|un|una|le|les|un|une|il|lo|gli|de|het|o|os|as)\s+/i,
    '',
  );
  return s.trim();
}

/** Levenshtein-Distanz – für „fast richtig"-Feedback im Schreib-Modus. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = new Array<number>(b.length + 1);
  let cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/** Mehrere gültige Antworten zulassen: "Haus, Gebäude" oder "Haus / Gebäude". */
export function answerVariants(value: string): string[] {
  return value
    .split(/[,;/]|\bbzw\.?\b|\boder\b/i)
    .map((s) => s.trim())
    .filter(Boolean);
}
