/**
 * Spracherkennung und Sprach-Metadaten.
 *
 * Erweiterbar: Für eine neue Sprache genügt ein weiterer Eintrag in LANGUAGES
 * (plus der Sprachcode in types.ts). Die Erkennung arbeitet rein statistisch
 * über Funktionswörter, typische Zeichen und Wortendungen – das reicht für
 * Vokabellisten und braucht kein Netz.
 */
import type { LangCode } from '../types';

export interface LanguageProfile {
  code: LangCode;
  /** Anzeigename in der App. */
  label: string;
  flag: string;
  /** Sprachmodell(e) für Tesseract. */
  tesseract: string;
  /** Häufige Funktionswörter/Artikel (kleingeschrieben). */
  words: string[];
  /** Zeichen, die für diese Sprache sprechen. */
  chars: string[];
  /** Typische Wortendungen. */
  endings: string[];
}

export const LANGUAGES: LanguageProfile[] = [
  {
    code: 'de',
    label: 'Deutsch',
    flag: '🇩🇪',
    tesseract: 'deu',
    words: ['der', 'die', 'das', 'ein', 'eine', 'sich', 'nicht', 'und', 'mit', 'zu', 'auf', 'für'],
    chars: ['ä', 'ö', 'ü', 'ß'],
    endings: ['ung', 'keit', 'heit', 'chen', 'lich', 'schaft', 'en'],
  },
  {
    code: 'en',
    label: 'Englisch',
    flag: '🇬🇧',
    tesseract: 'eng',
    words: ['the', 'to', 'a', 'an', 'of', 'and', 'in', 'is', 'it', 'with', 'for', 'be'],
    chars: [],
    endings: ['ing', 'tion', 'ness', 'ment', 'able', 'ly'],
  },
  {
    code: 'es',
    label: 'Spanisch',
    flag: '🇪🇸',
    tesseract: 'spa',
    words: ['el', 'la', 'los', 'las', 'un', 'una', 'de', 'que', 'por', 'con', 'para', 'se'],
    chars: ['ñ', '¿', '¡'],
    endings: ['ar', 'er', 'ir', 'ción', 'dad', 'mente', 'ado'],
  },
  {
    code: 'fr',
    label: 'Französisch',
    flag: '🇫🇷',
    tesseract: 'fra',
    words: ['le', 'la', 'les', 'un', 'une', 'des', 'du', 'être', 'avoir', 'dans', 'pour', 'se'],
    chars: ['ç', 'œ', 'è', 'ê', 'à', 'û'],
    endings: ['eux', 'tion', 'ment', 'oir', 'er', 'ir', 'ée'],
  },
  {
    code: 'it',
    label: 'Italienisch',
    flag: '🇮🇹',
    tesseract: 'ita',
    words: ['il', 'lo', 'la', 'gli', 'le', 'un', 'una', 'di', 'che', 'per', 'con', 'essere'],
    chars: ['à', 'è', 'ì', 'ò', 'ù'],
    endings: ['are', 'ere', 'ire', 'zione', 'mente', 'ità'],
  },
  {
    code: 'la',
    label: 'Latein',
    flag: '🏛️',
    tesseract: 'lat',
    words: ['et', 'in', 'est', 'non', 'cum', 'ad', 'sed', 'qui', 'quae', 'esse'],
    chars: [],
    endings: ['us', 'um', 'ae', 'is', 'ere', 'tio', 'orum', 'ibus'],
  },
  {
    code: 'pt',
    label: 'Portugiesisch',
    flag: '🇵🇹',
    tesseract: 'por',
    words: ['o', 'a', 'os', 'as', 'um', 'uma', 'de', 'que', 'para', 'com', 'não', 'se'],
    chars: ['ã', 'õ', 'ç', 'á', 'ê'],
    endings: ['ção', 'ar', 'er', 'ir', 'mente', 'dade'],
  },
  {
    code: 'nl',
    label: 'Niederländisch',
    flag: '🇳🇱',
    tesseract: 'nld',
    words: ['de', 'het', 'een', 'van', 'en', 'te', 'zijn', 'met', 'voor', 'niet', 'op'],
    chars: ['ij'],
    endings: ['en', 'lijk', 'heid', 'ing', 'tie'],
  },
];

export const LANG_BY_CODE = new Map<LangCode, LanguageProfile>(LANGUAGES.map((l) => [l.code, l]));

export function langLabel(code: LangCode): string {
  return LANG_BY_CODE.get(code)?.label ?? 'Unbekannt';
}

export function langFlag(code: LangCode): string {
  return LANG_BY_CODE.get(code)?.flag ?? '🌐';
}

/** Tesseract-Sprachcode ("deu") -> unser Code ("de"). */
export function tesseractToCode(t: string): LangCode {
  return LANGUAGES.find((l) => l.tesseract === t)?.code ?? 'unknown';
}

interface LangScore {
  code: LangCode;
  score: number;
}

/**
 * Bewertet, wie gut eine Wortliste zu jeder Sprache passt.
 * Rückgabe absteigend sortiert; score ist ein normalisierter Wert (0 – ~1).
 */
export function scoreLanguages(texts: string[]): LangScore[] {
  const joined = texts.join(' ').toLowerCase();
  const tokens = joined.split(/[^\p{L}]+/u).filter((t) => t.length > 0);
  if (tokens.length === 0) return LANGUAGES.map((l) => ({ code: l.code, score: 0 }));

  const scores: LangScore[] = LANGUAGES.map((profile) => {
    let score = 0;

    // 1. Funktionswörter – das stärkste Signal bei Vokabellisten mit Artikeln.
    const wordSet = new Set(profile.words);
    let hits = 0;
    for (const token of tokens) if (wordSet.has(token)) hits++;
    score += (hits / tokens.length) * 3;

    // 2. Sprachtypische Zeichen.
    let charHits = 0;
    for (const ch of profile.chars) {
      const count = joined.split(ch).length - 1;
      charHits += count;
    }
    score += Math.min(charHits / Math.max(tokens.length, 1), 0.5) * 2;

    // 3. Wortendungen.
    let endingHits = 0;
    for (const token of tokens) {
      if (token.length < 4) continue;
      for (const ending of profile.endings) {
        if (token.endsWith(ending)) {
          endingHits++;
          break;
        }
      }
    }
    score += (endingHits / tokens.length) * 1.2;

    return { code: profile.code, score };
  });

  scores.sort((a, b) => b.score - a.score);
  return scores;
}

/**
 * Erkennt die Sprachen zweier Spalten. Beide Seiten werden gemeinsam betrachtet,
 * damit nicht beiden Spalten dieselbe Sprache zugewiesen wird.
 */
export function detectPair(
  leftTexts: string[],
  rightTexts: string[],
): { srcLang: LangCode; dstLang: LangCode } {
  const left = scoreLanguages(leftTexts);
  const right = scoreLanguages(rightTexts);

  let best = { src: left[0].code, dst: right[0].code, total: -1 };
  for (const l of left.slice(0, 4)) {
    for (const r of right.slice(0, 4)) {
      if (l.code === r.code) continue;
      const total = l.score + r.score;
      if (total > best.total) best = { src: l.code, dst: r.code, total };
    }
  }

  // Bei extrem schwacher Datenlage lieber "unbekannt" melden als raten.
  const srcLang = left[0].score < 0.05 ? 'unknown' : best.src;
  const dstLang = right[0].score < 0.05 ? 'unknown' : best.dst;
  return { srcLang, dstLang };
}

/** Erkennt eine Sprachüberschrift wie "English" / "Deutsch" in einer Zelle. */
const HEADER_WORDS: Record<string, LangCode> = {
  deutsch: 'de',
  german: 'de',
  alemán: 'de',
  allemand: 'de',
  englisch: 'en',
  english: 'en',
  inglés: 'en',
  anglais: 'en',
  spanisch: 'es',
  spanish: 'es',
  español: 'es',
  espanol: 'es',
  französisch: 'fr',
  franzoesisch: 'fr',
  french: 'fr',
  français: 'fr',
  francais: 'fr',
  italienisch: 'it',
  italian: 'it',
  italiano: 'it',
  latein: 'la',
  latin: 'la',
  lateinisch: 'la',
  portugiesisch: 'pt',
  portuguese: 'pt',
  português: 'pt',
  niederländisch: 'nl',
  dutch: 'nl',
  nederlands: 'nl',
};

export function headerLang(cell: string): LangCode | null {
  const key = cell.trim().toLowerCase().replace(/[:.]/g, '');
  return HEADER_WORDS[key] ?? null;
}
