/**
 * Vokabel-Parser: macht aus OCR-Rohdaten strukturierte Vokabelpaare.
 *
 * Die App probiert drei Verfahren – in dieser Reihenfolge, weil die
 * Verlässlichkeit in dieser Reihenfolge abnimmt:
 *
 *   1. SPALTEN      Wortkoordinaten verraten eine senkrechte Trennlinie
 *                   (Tabellen, zweispaltige Arbeitsblätter, Buchseiten).
 *   2. TRENNZEICHEN Jede Zeile enthält ein Trennzeichen: – , - , = , : , → , |
 *   3. WECHSELND    Begriff und Übersetzung stehen abwechselnd untereinander.
 *
 * Jeder Eintrag bekommt eine Konfidenz. Alles Unsichere wird markiert, statt
 * es stillschweigend zu übernehmen – der Nutzer soll Fehler sehen können.
 */
import type {
  BBox,
  DraftEntry,
  InkColor,
  OcrLine,
  OcrResult,
  ParseMethod,
  ParseResult,
} from '../types';
import { detectPair, headerLang } from './languages';
import { uid } from '../lib/util';

interface Cell {
  text: string;
  conf: number;
}

interface Pair {
  left: Cell;
  right: Cell;
  /** Position im Foto – damit die Prüfansicht den Ausschnitt zeigen kann. */
  bbox?: BBox;
  /** Schriftfarbe der Quellzeile(n). */
  ink?: InkColor;
}

/** Umschließendes Rechteck mehrerer Zeilen. */
function unionBBox(...boxes: (BBox | undefined)[]): BBox | undefined {
  const valid = boxes.filter((b): b is BBox => Boolean(b));
  if (valid.length === 0) return undefined;
  return {
    x0: Math.min(...valid.map((b) => b.x0)),
    y0: Math.min(...valid.map((b) => b.y0)),
    x1: Math.max(...valid.map((b) => b.x1)),
    y1: Math.max(...valid.map((b) => b.y1)),
  };
}

/** Von zwei Zeilenfarben die "auffälligere" behalten. */
function mergeInk(a?: InkColor, b?: InkColor): InkColor | undefined {
  if (a?.colored) return a;
  if (b?.colored) return b;
  return a ?? b;
}

/** Verlässlichkeits-Faktor je Verfahren – fließt in die Konfidenz ein. */
const METHOD_FACTOR: Record<ParseMethod, number> = {
  columns: 1,
  separator: 0.95,
  alternating: 0.8,
  ai: 1,
};

// ---------------------------------------------------------------- Textputz

/** Führende Nummerierung entfernen: "12." / "3)" / "7 -" */
function stripLeadingNumber(text: string): string {
  return text.replace(/^\s*\(?\d{1,3}\)?\s*[.)\]:•-]?\s+/, '');
}

/** Aufzählungszeichen und Rauschen an den Rändern entfernen. */
function cleanCell(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim();
  s = stripLeadingNumber(s);
  s = s.replace(/^[•·*–—>\-—–|]+\s*/, '');
  s = s.replace(/\s*[|_~^]+\s*$/, '');
  s = s.replace(/\s*[.,;:]+$/, '');
  return s.trim();
}

/**
 * Grammatikangaben am Ende abtrennen: "casa (f.)" -> Begriff "casa", Notiz "f."
 * Der Begriff selbst bleibt exakt so, wie er auf dem Blatt steht.
 */
function splitNote(text: string): { text: string; note?: string } {
  const match = text.match(/^(.*?)[\s]*[([{]([^)\]}]{1,24})[)\]}]\s*$/);
  if (!match) return { text };
  const base = match[1].trim();
  const note = match[2].trim();
  if (base.length === 0) return { text };
  return { text: base, note };
}

function isJunk(text: string): boolean {
  if (text.length === 0) return true;
  if (text.length > 80) return true;
  if (!/\p{L}/u.test(text)) return true; // keine Buchstaben -> Seitenzahl o. Ä.
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  return letters / text.length < 0.4; // überwiegend Sonderzeichen -> OCR-Müll
}

// ------------------------------------------------------- Verfahren 1: Spalten

interface ColumnSplit {
  boundary: number;
  support: number; // Anteil der Zeilen, die diese Trennung stützen
}

/**
 * Sucht eine senkrechte Trennlinie zwischen zwei Spalten.
 * Idee: In jeder Zeile ist der größte Wortabstand ein Kandidat. Wenn viele
 * Zeilen ihren größten Abstand an ungefähr derselben x-Position haben,
 * ist das die Spaltengrenze.
 */
function findColumnBoundary(lines: OcrLine[], pageWidth: number): ColumnSplit | null {
  const usable = lines.filter((l) => l.words.length >= 2);
  if (usable.length < 3) return null;

  // Typische Wortabstände messen, um "großer Abstand" zu kalibrieren.
  const allGaps: number[] = [];
  for (const line of usable) {
    for (let i = 0; i < line.words.length - 1; i++) {
      allGaps.push(Math.max(0, line.words[i + 1].bbox.x0 - line.words[i].bbox.x1));
    }
  }
  if (allGaps.length === 0) return null;
  allGaps.sort((a, b) => a - b);
  const medianGap = allGaps[Math.floor(allGaps.length / 2)] || 1;
  const minGap = Math.max(pageWidth * 0.03, medianGap * 2.2, 12);

  // Je Zeile den größten Abstand als Kandidaten sammeln.
  const candidates: number[] = [];
  for (const line of usable) {
    let best = 0;
    let bestCenter = -1;
    for (let i = 0; i < line.words.length - 1; i++) {
      const gap = line.words[i + 1].bbox.x0 - line.words[i].bbox.x1;
      if (gap > best) {
        best = gap;
        bestCenter = (line.words[i].bbox.x1 + line.words[i + 1].bbox.x0) / 2;
      }
    }
    if (best >= minGap && bestCenter > pageWidth * 0.15 && bestCenter < pageWidth * 0.88) {
      candidates.push(bestCenter);
    }
  }
  if (candidates.length < 3) return null;

  // Häufungspunkt suchen (einfaches Clustering über ein gleitendes Fenster).
  const tolerance = pageWidth * 0.07;
  candidates.sort((a, b) => a - b);
  let bestCluster: number[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const cluster: number[] = [];
    for (let j = i; j < candidates.length; j++) {
      if (candidates[j] - candidates[i] > tolerance * 2) break;
      cluster.push(candidates[j]);
    }
    if (cluster.length > bestCluster.length) bestCluster = cluster;
  }

  const support = bestCluster.length / usable.length;
  if (bestCluster.length < 3 || support < 0.5) return null;

  const boundary = bestCluster[Math.floor(bestCluster.length / 2)];
  return { boundary, support };
}

function splitByColumn(lines: OcrLine[], boundary: number): { pairs: Pair[]; ignored: string[] } {
  const pairs: Pair[] = [];
  const ignored: string[] = [];

  for (const line of lines) {
    if (line.words.length === 0) {
      ignored.push(line.text);
      continue;
    }
    const leftWords = line.words.filter((w) => (w.bbox.x0 + w.bbox.x1) / 2 < boundary);
    const rightWords = line.words.filter((w) => (w.bbox.x0 + w.bbox.x1) / 2 >= boundary);

    const mkCell = (words: typeof line.words): Cell => ({
      text: cleanCell(words.map((w) => w.text).join(' ')),
      conf:
        words.length === 0
          ? 0
          : words.reduce((min, w) => Math.min(min, w.confidence), 100) / 100,
    });

    const left = mkCell(leftWords);
    const right = mkCell(rightWords);

    if (left.text && right.text) {
      pairs.push({ left, right, bbox: line.bbox, ink: line.ink });
      continue;
    }

    // Nur eine Spalte gefüllt: meistens ein Zeilenumbruch innerhalb eines
    // Eintrags. Dann an den vorherigen Eintrag anhängen statt wegwerfen.
    const previous = pairs[pairs.length - 1];
    if (previous && (left.text || right.text)) {
      const side = left.text ? 'left' : 'right';
      const cell = left.text ? left : right;
      // Andersfarbige Zeilen gehören nicht zum vorherigen Eintrag: ein blauer
      // Beispielsatz unter einer schwarzen Vokabel ist eine eigene Zeile,
      // keine Fortsetzung. Ohne diese Prüfung würde er die Vokabel verunreinigen.
      const sameInk = Boolean(previous.ink?.colored) === Boolean(line.ink?.colored);
      // Nur anhängen, wenn es plausibel eine Fortsetzung ist (kurzer Zusatz).
      if (sameInk && cell.text.length <= 30 && previous[side].text.length + cell.text.length <= 80) {
        previous[side] = {
          text: `${previous[side].text} ${cell.text}`.trim(),
          conf: Math.min(previous[side].conf, cell.conf),
        };
        previous.bbox = unionBBox(previous.bbox, line.bbox);
        previous.ink = mergeInk(previous.ink, line.ink);
        continue;
      }
    }
    ignored.push(line.text);
  }

  return { pairs, ignored };
}

// ------------------------------------------- Verfahren 1b: Spaltenbänder
/**
 * Zweiter Spalten-Fall: Die OCR-Engine hat die beiden Spalten als getrennte
 * Textblöcke geliefert – dann steht in jeder Zeile nur EINE Zelle, und der
 * Abstand innerhalb der Zeile verrät nichts mehr.
 *
 * Vorgehen: Wir suchen einen senkrechten Streifen, den keine Zeile berührt
 * ("weiße Gasse"), und ordnen danach linke und rechte Zeilen über ihre
 * senkrechte Überlappung einander zu. Das ist deutlich robuster, als sich auf
 * die Reihenfolge der Zeilen zu verlassen.
 */
function splitByColumnBands(
  lines: OcrLine[],
  pageWidth: number,
): { pairs: Pair[]; ignored: string[] } | null {
  if (lines.length < 4) return null;

  // Sehr breite Zeilen (Überschriften, Fließtext) stören die Gassensuche.
  const narrow = lines.filter((l) => l.bbox.x1 - l.bbox.x0 < pageWidth * 0.75);
  if (narrow.length < 4) return null;

  // Belegung je x-Position zählen.
  const bins = 200;
  const coverage = new Int32Array(bins);
  for (const line of narrow) {
    const from = Math.max(0, Math.floor((line.bbox.x0 / pageWidth) * bins));
    const to = Math.min(bins - 1, Math.ceil((line.bbox.x1 / pageWidth) * bins));
    for (let i = from; i <= to; i++) coverage[i]++;
  }

  // Breiteste freie Gasse im mittleren Bereich suchen.
  const searchFrom = Math.floor(bins * 0.18);
  const searchTo = Math.ceil(bins * 0.85);
  let bestStart = -1;
  let bestLength = 0;
  let runStart = -1;
  for (let i = searchFrom; i <= searchTo; i++) {
    if (coverage[i] === 0) {
      if (runStart < 0) runStart = i;
      const length = i - runStart + 1;
      if (length > bestLength) {
        bestLength = length;
        bestStart = runStart;
      }
    } else {
      runStart = -1;
    }
  }
  // Die Gasse muss spürbar breit sein, sonst ist es nur ein Wortabstand.
  if (bestStart < 0 || bestLength < bins * 0.04) return null;

  const boundary = ((bestStart + bestLength / 2) / bins) * pageWidth;

  const left = narrow.filter((l) => l.bbox.x1 <= boundary);
  const right = narrow.filter((l) => l.bbox.x0 >= boundary);
  if (left.length < 2 || right.length < 2) return null;
  // Grob gleich viele Zeilen je Spalte – sonst ist es keine Vokabeltabelle.
  const ratio = Math.min(left.length, right.length) / Math.max(left.length, right.length);
  if (ratio < 0.5) return null;

  const matched = pairColumnLines(left, right);
  const pairs: Pair[] = [];
  const ignored: string[] = matched.unmatched.map((l) => l.text);

  for (const [leftLine, rightLine] of matched.pairs) {
    const leftText = cleanCell(leftLine.text);
    const rightText = cleanCell(rightLine.text);
    if (!leftText || !rightText) {
      ignored.push(`${leftLine.text} ${rightLine.text}`.trim());
      continue;
    }
    pairs.push({
      left: { text: leftText, conf: lineConfidence(leftLine) },
      right: { text: rightText, conf: lineConfidence(rightLine) },
      bbox: unionBBox(leftLine.bbox, rightLine.bbox),
      ink: mergeInk(leftLine.ink, rightLine.ink),
    });
  }

  for (const line of lines) {
    if (line.bbox.x1 - line.bbox.x0 >= pageWidth * 0.75) ignored.push(line.text);
  }

  if (pairs.length < 2) return null;
  return { pairs, ignored };
}

/**
 * Ordnet linke und rechte Spaltenzeilen einander zu.
 *
 * Zwei Fallstricke, die hier abgefangen werden:
 *   - Die Spalten sitzen oft nicht exakt auf gleicher Höhe (Restschräglage,
 *     Handschrift). Deshalb wird zuerst der systematische Höhenversatz
 *     geschätzt und herausgerechnet.
 *   - Eine Spalte kann eine Zeile mehr haben (Überschrift, Bildrauschen).
 *     Die Zuordnung läuft deshalb reihenfolgeerhaltend wie ein Reißverschluss
 *     und lässt einzelne Zeilen übrig, statt alles zu verschieben.
 */
function pairColumnLines(
  leftLines: OcrLine[],
  rightLines: OcrLine[],
): { pairs: [OcrLine, OcrLine][]; unmatched: OcrLine[] } {
  const byY = (a: OcrLine, b: OcrLine) => a.bbox.y0 - b.bbox.y0;
  const left = [...leftLines].sort(byY);
  const right = [...rightLines].sort(byY);
  const center = (l: OcrLine) => (l.bbox.y0 + l.bbox.y1) / 2;

  const heights = [...left, ...right].map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b) => a - b);
  const lineHeight = heights[Math.floor(heights.length / 2)] || 20;

  // Systematischen Versatz als Median der nächstliegenden Abstände schätzen.
  const deltas: number[] = [];
  for (const l of left) {
    let best = Infinity;
    for (const r of right) {
      const d = center(r) - center(l);
      if (Math.abs(d) < Math.abs(best)) best = d;
    }
    if (Number.isFinite(best)) deltas.push(best);
  }
  deltas.sort((a, b) => a - b);
  const offset = deltas.length > 0 ? deltas[Math.floor(deltas.length / 2)] : 0;

  const pairs: [OcrLine, OcrLine][] = [];
  const unmatched: OcrLine[] = [];
  const tolerance = lineHeight * 0.8;

  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    const diff = center(right[j]) - offset - center(left[i]);
    if (Math.abs(diff) <= tolerance) {
      pairs.push([left[i], right[j]]);
      i++;
      j++;
    } else if (diff < 0) {
      unmatched.push(right[j]);
      j++;
    } else {
      unmatched.push(left[i]);
      i++;
    }
  }
  while (i < left.length) unmatched.push(left[i++]);
  while (j < right.length) unmatched.push(right[j++]);

  return { pairs, unmatched };
}

// -------------------------------------------------- Verfahren 2: Trennzeichen

/** Kandidaten in absteigender Eindeutigkeit. */
const SEPARATORS: { name: string; re: RegExp }[] = [
  { name: 'pfeil', re: /\s*(?:->|=>|→|⇒)\s*/ },
  { name: 'gedankenstrich', re: /\s+[–—]\s+/ },
  { name: 'tabulator', re: /\t+/ },
  { name: 'gleich', re: /\s*=\s*/ },
  { name: 'pipe', re: /\s*\|\s*/ },
  { name: 'doppelpunkt', re: /\s*:\s+/ },
  { name: 'semikolon', re: /\s*;\s+/ },
  { name: 'bindestrich', re: /\s+-\s+/ },
  { name: 'grosser abstand', re: /\s{3,}/ },
];

function splitBySeparator(lines: OcrLine[]): { pairs: Pair[]; ignored: string[] } | null {
  const usable = lines
    .filter((l) => l.text.trim().length > 0)
    .map((l) => ({ text: l.text, conf: lineConfidence(l), bbox: l.bbox, ink: l.ink }));
  if (usable.length < 2) return null;

  let bestName = '';
  let bestHits = 0;
  let bestRe: RegExp | null = null;

  for (const sep of SEPARATORS) {
    let hits = 0;
    for (const line of usable) {
      const parts = line.text.split(sep.re);
      if (parts.length === 2 && parts[0].trim() && parts[1].trim()) hits++;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestName = sep.name;
      bestRe = sep.re;
    }
  }

  if (!bestRe || bestHits < 2 || bestHits / usable.length < 0.5) return null;
  void bestName;

  const pairs: Pair[] = [];
  const ignored: string[] = [];
  for (const line of usable) {
    const parts = line.text.split(bestRe);
    if (parts.length !== 2) {
      ignored.push(line.text);
      continue;
    }
    const left = cleanCell(parts[0]);
    const right = cleanCell(parts[1]);
    if (!left || !right) {
      ignored.push(line.text);
      continue;
    }
    pairs.push({
      left: { text: left, conf: line.conf },
      right: { text: right, conf: line.conf },
      bbox: line.bbox,
      ink: line.ink,
    });
  }
  return { pairs, ignored };
}

// --------------------------------------------------- Verfahren 3: Wechselnd

function splitAlternating(lines: OcrLine[]): { pairs: Pair[]; ignored: string[] } {
  const usable = lines.filter((l) => cleanCell(l.text).length > 0);
  const pairs: Pair[] = [];
  const ignored: string[] = [];

  if (usable.length < 2) return { pairs, ignored: usable.map((l) => l.text) };

  // Zeilenabstände messen, um Absatzgruppen zu erkennen.
  const gaps: number[] = [];
  for (let i = 1; i < usable.length; i++) {
    gaps.push(usable[i].bbox.y0 - usable[i - 1].bbox.y1);
  }
  const sorted = gaps.slice().sort((a, b) => a - b);
  const medianGap = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : 0;
  const blockGap = Math.max(medianGap * 1.8, medianGap + 6);

  // In Gruppen aufteilen.
  const groups: OcrLine[][] = [[usable[0]]];
  for (let i = 1; i < usable.length; i++) {
    const gap = usable[i].bbox.y0 - usable[i - 1].bbox.y1;
    if (gap > blockGap) groups.push([usable[i]]);
    else groups[groups.length - 1].push(usable[i]);
  }

  const pairGroups = groups.filter((g) => g.length === 2).length;
  const useGroups = groups.length >= 2 && pairGroups / groups.length >= 0.6;

  const push = (a: OcrLine, b: OcrLine) => {
    const left = cleanCell(a.text);
    const right = cleanCell(b.text);
    if (!left || !right) {
      if (a.text) ignored.push(a.text);
      if (b.text) ignored.push(b.text);
      return;
    }
    pairs.push({
      left: { text: left, conf: lineConfidence(a) },
      right: { text: right, conf: lineConfidence(b) },
      bbox: unionBBox(a.bbox, b.bbox),
      ink: mergeInk(a.ink, b.ink),
    });
  };

  if (useGroups) {
    for (const group of groups) {
      if (group.length === 2) push(group[0], group[1]);
      else if (group.length === 1) ignored.push(group[0].text);
      else {
        for (let i = 0; i + 1 < group.length; i += 2) push(group[i], group[i + 1]);
        if (group.length % 2 === 1) ignored.push(group[group.length - 1].text);
      }
    }
  } else {
    for (let i = 0; i + 1 < usable.length; i += 2) push(usable[i], usable[i + 1]);
    if (usable.length % 2 === 1) ignored.push(usable[usable.length - 1].text);
  }

  return { pairs, ignored };
}

// ------------------------------------------------------------------ Gemeinsam

function lineConfidence(line: OcrLine): number {
  if (line.words.length === 0) return line.confidence / 100;
  const min = line.words.reduce((m, w) => Math.min(m, w.confidence), 100);
  const avg = line.words.reduce((s, w) => s + w.confidence, 0) / line.words.length;
  // Das schwächste Wort zieht das Ergebnis bewusst nach unten.
  return (min * 0.6 + avg * 0.4) / 100;
}

function toEntries(pairs: Pair[], method: ParseMethod): { entries: DraftEntry[]; dropped: string[] } {
  const entries: DraftEntry[] = [];
  const dropped: string[] = [];
  const seen = new Set<string>();

  for (const pair of pairs) {
    const leftSplit = splitNote(pair.left.text);
    const rightSplit = splitNote(pair.right.text);
    const term = leftSplit.text;
    const translation = rightSplit.text;

    if (isJunk(term) || isJunk(translation)) {
      dropped.push(`${pair.left.text} | ${pair.right.text}`.trim());
      continue;
    }

    const key = `${term.toLowerCase()}→${translation.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const rawConf = Math.min(pair.left.conf, pair.right.conf) * METHOD_FACTOR[method];

    const reasons: string[] = [];
    // Strengere Schwelle als zuvor: lieber einmal zu viel nachfragen als eine
    // falsch gelesene Vokabel unbemerkt ins Lernset übernehmen.
    if (rawConf < 0.82) reasons.push('Texterkennung unsicher');
    if (term.split(' ').length > 6 || translation.split(' ').length > 6)
      reasons.push('Ungewöhnlich lang – evtl. zwei Zeilen zusammengefallen');
    if (/[|_~^{}\\<>]/.test(term + translation)) reasons.push('Verdächtige Zeichen erkannt');
    if (term.toLowerCase() === translation.toLowerCase())
      reasons.push('Begriff und Übersetzung sind identisch');
    // Einzelne Buchstaben oder Ziffernreste sind fast immer Lesefehler.
    if (term.replace(/\W/g, '').length <= 1 || translation.replace(/\W/g, '').length <= 1)
      reasons.push('Sehr kurzer Eintrag – bitte prüfen');
    if (/\d{2,}/.test(term) || /\d{2,}/.test(translation))
      reasons.push('Enthält Zahlen – evtl. Seitenzahl oder Nummerierung');

    const note = [leftSplit.note, rightSplit.note].filter(Boolean).join(' · ') || undefined;

    entries.push({
      id: uid('e'),
      term,
      translation,
      note,
      confidence: Math.max(0, Math.min(1, rawConf)),
      needsReview: reasons.length > 0,
      reviewReason: reasons[0],
      source: method,
      bbox: pair.bbox,
      ink: pair.ink,
    });
  }

  return { entries, dropped };
}

/**
 * Hauptfunktion: OCR-Ergebnis -> Vokabelpaare + Sprachvorschlag.
 *
 * `skipColored` entfernt farbig gedruckte Zeilen, BEVOR Paare gebildet werden.
 * Das ist wichtiger als es klingt: Ein blauer Beispielsatz, der quer über beide
 * Spalten läuft, würde sonst zu einem Scheinpaar zerlegt oder an die Vokabel
 * darüber angehängt. Erst herausfiltern, dann zuordnen.
 */
export function parseVocabulary(
  ocr: OcrResult,
  options: { skipColored?: boolean } = {},
): ParseResult {
  const warnings: string[] = [];
  let removedColored = 0;
  const lines = ocr.lines.filter((l) => {
    if (l.text.trim().length === 0) return false;
    // Hochkant-Artefakte am Blattrand (Schatten, Heftrand) aussortieren:
    // echte Textzeilen sind breiter als hoch.
    const width = l.bbox.x1 - l.bbox.x0;
    const height = l.bbox.y1 - l.bbox.y0;
    if (height > width * 2 && width < ocr.pageWidth * 0.05) return false;
    if (options.skipColored && l.ink?.colored) {
      removedColored++;
      return false;
    }
    return true;
  });

  if (lines.length === 0) {
    return {
      entries: [],
      method: 'separator',
      srcLang: 'unknown',
      dstLang: 'unknown',
      ignoredLines: [],
      warnings: ['Auf dem Foto wurde kein Text gefunden.'],
    };
  }

  let method: ParseMethod = 'alternating';
  let pairs: Pair[] = [];
  let ignored: string[] = [];

  // 1a. Spalten – jede Zeile enthält beide Zellen (klassische Tabelle)
  const column = findColumnBoundary(lines, ocr.pageWidth);
  if (column) {
    const result = splitByColumn(lines, column.boundary);
    if (result.pairs.length >= 2) {
      method = 'columns';
      pairs = result.pairs;
      ignored = result.ignored;
    }
  }

  // 1b. Spalten – die Engine hat die Spalten als getrennte Blöcke geliefert
  if (pairs.length === 0) {
    const result = splitByColumnBands(lines, ocr.pageWidth);
    if (result) {
      method = 'columns';
      pairs = result.pairs;
      ignored = result.ignored;
    }
  }

  // 2. Trennzeichen
  if (pairs.length === 0) {
    const result = splitBySeparator(lines);
    if (result && result.pairs.length >= 2) {
      method = 'separator';
      pairs = result.pairs;
      ignored = result.ignored;
    }
  }

  // 3. Wechselnde Zeilen
  if (pairs.length === 0) {
    const result = splitAlternating(lines);
    method = 'alternating';
    pairs = result.pairs;
    ignored = result.ignored;
    if (pairs.length > 0) {
      warnings.push(
        'Es wurde kein klares Spalten- oder Trennzeichen-Layout erkannt. ' +
          'Begriff und Übersetzung wurden abwechselnd zugeordnet – bitte besonders sorgfältig prüfen.',
      );
    }
  }

  // Kopfzeile mit Sprachnamen ("English | Deutsch") auswerten und entfernen.
  let headerSrc = null as ReturnType<typeof headerLang>;
  let headerDst = null as ReturnType<typeof headerLang>;
  if (pairs.length > 0) {
    const first = pairs[0];
    const a = headerLang(first.left.text);
    const b = headerLang(first.right.text);
    if (a && b) {
      headerSrc = a;
      headerDst = b;
      ignored.push(`${first.left.text} | ${first.right.text}`);
      pairs = pairs.slice(1);
    }
  }

  const { entries, dropped } = toEntries(pairs, method);
  ignored = ignored.concat(dropped);

  const detected = detectPair(
    entries.map((e) => e.term),
    entries.map((e) => e.translation),
  );

  if (entries.length === 0) {
    warnings.push(
      'Es konnten keine Vokabelpaare gebildet werden. Achte darauf, dass Begriff und ' +
        'Übersetzung nebeneinander oder klar getrennt stehen.',
    );
  }

  const unsure = entries.filter((e) => e.needsReview).length;
  if (unsure > 0) {
    warnings.push(
      `${unsure} von ${entries.length} Einträgen konnten nicht eindeutig erkannt werden. Bitte überprüfe diese Einträge.`,
    );
  }
  if (ocr.meanConfidence > 0 && ocr.meanConfidence < 70) {
    warnings.push('Die Textqualität des Fotos ist niedrig – ein neues Foto liefert oft bessere Ergebnisse.');
  }

  // Sind farbige Zeilen bereits vorher entfernt worden, zählt deren Anzahl –
  // sonst die farbigen Einträge im Ergebnis.
  const coloredCount = removedColored || entries.filter((e) => e.ink?.colored).length;

  return {
    entries,
    method,
    srcLang: headerSrc ?? detected.srcLang,
    dstLang: headerDst ?? detected.dstLang,
    ignoredLines: ignored.filter((l) => l.trim().length > 0),
    warnings,
    coloredCount,
  };
}
