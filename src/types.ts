/** Zentrale Datentypen der App. */

/** Von der App unterstützte Sprachen. Neue Sprache = ein Eintrag hier + Profil in ocr/languages.ts. */
export type LangCode =
  | 'de'
  | 'en'
  | 'es'
  | 'fr'
  | 'it'
  | 'la'
  | 'pt'
  | 'nl'
  | 'unknown';

/** Lernstatus einer Vokabel – wird aus den SRS-Daten abgeleitet. */
export type CardStatus = 'new' | 'learning' | 'shaky' | 'known' | 'difficult';

/** Antwortqualität, die der Nutzer (direkt oder indirekt) gibt. */
export type Grade = 0 | 1 | 2 | 3; // 0 falsch, 1 unsicher, 2 gewusst, 3 sofort gewusst

export interface Card {
  id: string;
  setId: string;
  /** Begriff in der Ausgangssprache, z. B. "to eat". */
  term: string;
  /** Übersetzung in der Zielsprache, z. B. "comer". */
  translation: string;
  /** Optionale Zusatzangabe aus dem Blatt, z. B. "(unregelmäßig)" oder "pl." */
  note?: string;
  createdAt: number;

  // --- Spaced-Repetition-Zustand ---
  /** Leichtigkeitsfaktor (SM-2-artig), 1.3 – 2.8. */
  ease: number;
  /** Aktuelles Intervall in Minuten. */
  intervalMin: number;
  /** Anzahl erfolgreicher Wiederholungen in Folge. */
  reps: number;
  /** Wie oft die Vokabel nach einer erfolgreichen Phase wieder falsch war. */
  lapses: number;
  /** Zeitpunkt der nächsten Fälligkeit (ms). */
  dueAt: number;

  // --- Statistik ---
  correct: number;
  wrong: number;
  lastSeenAt?: number;
}

export interface VocabSet {
  id: string;
  name: string;
  srcLang: LangCode;
  dstLang: LangCode;
  createdAt: number;
  updatedAt: number;
  /** Gesamte Lernzeit in ms. */
  studyMs: number;
  /** Anzahl abgeschlossener Lernrunden. */
  sessions: number;
  /** Zugehöriger Ordner. Fehlt oder null = noch nicht einsortiert. */
  folderId?: string | null;
}

/** Ordner zum Gruppieren von Lernsets, z. B. "Englisch Klassenarbeit 12.03.". */
export interface Folder {
  id: string;
  name: string;
  /** Farbakzent für die Übersicht (CSS-Farbe). */
  color: string;
  createdAt: number;
}

/** Rechteck im Foto – erlaubt es, jeden Eintrag im Original nachzuschlagen. */
export interface BBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Ein vom Parser erkanntes Vokabelpaar, bevor der Nutzer es bestätigt. */
export interface DraftEntry {
  id: string;
  term: string;
  translation: string;
  note?: string;
  /** 0 – 1. Kombination aus OCR-Konfidenz und Verlässlichkeit des Layout-Verfahrens. */
  confidence: number;
  /** true => in der Prüfansicht hervorheben. */
  needsReview: boolean;
  /** Kurzer Grund, warum geprüft werden sollte. */
  reviewReason?: string;
  /** Herkunft: so kann der Nutzer nachvollziehen, wie erkannt wurde. */
  source: ParseMethod;
  /** Position im Foto – für die Ausschnittsvorschau in der Prüfansicht. */
  bbox?: BBox;
  /** Erkannte Textfarbe: farbige Zeilen sind auf Vokabelseiten oft Beispielsätze. */
  ink?: InkColor;
}

/** Ergebnis der Farbanalyse einer Textzeile. */
export interface InkColor {
  /** true = deutlich farbiger Text (nicht schwarz/grau). */
  colored: boolean;
  /** Farbton in Grad (0–360), nur sinnvoll wenn `colored`. */
  hue: number;
  /** Sättigung 0–1. */
  saturation: number;
  /** Menschenlesbarer Name, z. B. "blau". */
  name: string;
}

export type ParseMethod = 'columns' | 'separator' | 'alternating' | 'ai';

export interface ParseResult {
  entries: DraftEntry[];
  method: ParseMethod;
  /** Sprachvorschlag aus dem erkannten Text. */
  srcLang: LangCode;
  dstLang: LangCode;
  /** Zeilen, die zu keinem Paar geführt haben (z. B. Überschriften). */
  ignoredLines: string[];
  warnings: string[];
  /** Wie viele Einträge farbigen Text enthalten (Beispielsätze o. Ä.). */
  coloredCount?: number;
}

/** Qualitätsbewertung des Fotos, damit wir bei schlechten Bildern warnen können. */
export interface ImageQuality {
  /** Varianz des Laplace-Filters: klein => unscharf. */
  sharpness: number;
  /** Standardabweichung der Helligkeit: klein => kontrastarm. */
  contrast: number;
  /** Gemessene Schräglage in Grad (wird automatisch korrigiert). */
  skewDeg: number;
  warnings: string[];
}

export interface OcrLine {
  text: string;
  confidence: number;
  bbox: BBox;
  words: OcrWord[];
  /** Farbe des Textes in dieser Zeile, gemessen im Originalfoto. */
  ink?: InkColor;
}

export interface OcrWord {
  text: string;
  confidence: number;
  bbox: BBox;
}

export interface OcrResult {
  lines: OcrLine[];
  pageWidth: number;
  pageHeight: number;
  meanConfidence: number;
  rawText: string;
  /** Wie viele Durchgänge nötig waren (1 = Foto war eindeutig, 2 = Nachbesserung). */
  passes?: number;
}

export type AiProvider = 'off' | 'anthropic';

export interface Settings {
  /** Für Tesseract geladene Sprachmodelle, z. B. ["deu", "eng"]. */
  ocrLangs: string[];
  aiProvider: AiProvider;
  aiApiKey: string;
  aiModel: string;
  /** Neue Vokabeln pro Lernrunde. */
  newPerSession: number;
  /** Karten pro Lernrunde insgesamt. */
  sessionSize: number;
  /** Bei Eingabe-Quiz Groß-/Kleinschreibung und Akzente ignorieren. */
  lenientAnswers: boolean;
  /**
   * Farbig gedruckte Zeilen (blaue Beispielsätze, Merkkästen) beim Scannen
   * überspringen. Auf vielen Vokabelseiten ist genau das der Text, den man
   * nicht lernen muss.
   */
  ignoreColoredText: boolean;
  /**
   * Bei unsicherem Ergebnis automatisch einen zweiten Erkennungsdurchgang
   * mit anderer Bildaufbereitung starten. Genauer, aber langsamer.
   */
  thoroughScan: boolean;
}

export interface GlobalStats {
  /** ISO-Datum (YYYY-MM-DD) des letzten Lerntages. */
  lastStudyDay?: string;
  streak: number;
  bestStreak: number;
  totalAnswers: number;
  totalCorrect: number;
  totalStudyMs: number;
  /** Lernzeit je Tag in ms, key = YYYY-MM-DD. */
  daily: Record<string, number>;
}
