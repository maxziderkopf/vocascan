/**
 * Anbindung an Tesseract.js (OCR-Engine, läuft als WebAssembly im Browser).
 *
 * Wichtig für Offline-Betrieb: Die Sprachmodelle (*.traineddata) werden beim
 * ersten Scan aus dem Netz geladen und danach von Tesseract.js selbst im
 * Cache-Storage/IndexedDB abgelegt. Ab dem zweiten Scan funktioniert die
 * Erkennung ohne Internet.
 */
import type { OcrLine, OcrResult, OcrWord } from '../types';

type Worker = import('tesseract.js').Worker;

export interface OcrProgress {
  /** 0 – 1 */
  progress: number;
  label: string;
}

const STATUS_LABELS: Record<string, string> = {
  'loading tesseract core': 'OCR-Engine wird geladen …',
  'initializing tesseract': 'OCR-Engine wird gestartet …',
  'loading language traineddata': 'Sprachmodell wird geladen …',
  'initializing api': 'Texterkennung wird vorbereitet …',
  'recognizing text': 'Text wird erkannt …',
};

let workerPromise: Promise<Worker> | null = null;
let workerLangs = '';
let progressListener: ((p: OcrProgress) => void) | null = null;

/** Erzeugt (oder verwendet erneut) einen OCR-Worker für die gewünschten Sprachen. */
async function getWorker(langs: string[]): Promise<Worker> {
  const key = langs.join('+');
  if (workerPromise && workerLangs === key) return workerPromise;

  // Sprachen geändert -> alten Worker beenden.
  if (workerPromise) {
    const old = workerPromise;
    workerPromise = null;
    void old.then((w) => w.terminate()).catch(() => undefined);
  }

  workerLangs = key;
  workerPromise = (async () => {
    const { createWorker } = await import('tesseract.js');
    const worker = await createWorker(langs, 1 /* OEM.LSTM_ONLY */, {
      logger: (m) => {
        if (!progressListener) return;
        progressListener({
          progress: typeof m.progress === 'number' ? m.progress : 0,
          label: STATUS_LABELS[m.status] ?? 'Wird verarbeitet …',
        });
      },
    });
    await worker.setParameters({
      // Leerzeichen zwischen Wörtern erhalten – wir brauchen sie für die Spaltenerkennung.
      preserve_interword_spaces: '1',
      // Automatische Segmentierung: erkennt Blöcke und Spalten selbst.
      tessedit_pageseg_mode: '3' as never,
      user_defined_dpi: '300',
    });
    return worker;
  })();

  return workerPromise;
}

/** Worker freigeben (z. B. wenn die Sprachen in den Einstellungen geändert werden). */
export async function resetOcr(): Promise<void> {
  if (!workerPromise) return;
  const old = workerPromise;
  workerPromise = null;
  workerLangs = '';
  try {
    (await old).terminate();
  } catch {
    /* egal */
  }
}

/**
 * Führt die Texterkennung aus und liefert Zeilen inklusive Wortkoordinaten –
 * die Koordinaten sind die Grundlage für die Spaltenerkennung im Parser.
 */
export async function recognize(
  image: HTMLCanvasElement,
  langs: string[],
  onProgress?: (p: OcrProgress) => void,
): Promise<OcrResult> {
  progressListener = onProgress ?? null;
  try {
    return await recognizeOnce(image, langs);
  } finally {
    progressListener = null;
  }
}

/**
 * Zwei-Pass-Erkennung für mehr Verlässlichkeit.
 *
 * Der erste Durchgang läuft auf dem harten Schwarz-Weiß-Bild – das ist bei
 * sauberen Vorlagen am genauesten. Ist das Ergebnis unsicher (niedrige
 * Wortkonfidenz oder auffällig wenige Zeilen), wird ein zweiter Durchgang auf
 * dem kontrastnormalisierten Graustufenbild gestartet und das bessere Ergebnis
 * verwendet. Das kostet nur dann Zeit, wenn es nötig ist.
 */
export async function recognizeBest(
  binaryImage: HTMLCanvasElement,
  grayImage: HTMLCanvasElement,
  langs: string[],
  options: { thorough: boolean },
  onProgress?: (p: OcrProgress) => void,
): Promise<OcrResult> {
  progressListener = onProgress ?? null;
  try {
    const first = await recognizeOnce(binaryImage, langs);
    if (!options.thorough || isConfident(first)) {
      return { ...first, passes: 1 };
    }

    progressListener?.({ progress: 0.5, label: 'Zweiter Durchgang für mehr Genauigkeit …' });
    const second = await recognizeOnce(grayImage, langs);

    // Das Ergebnis mit dem höheren Gesamtwert gewinnt. Die Zeilenzahl fließt
    // mit ein, damit ein Durchgang mit wenigen, aber sicheren Fetzen nicht
    // gegen einen vollständigen mit leicht niedrigerer Konfidenz gewinnt.
    const better = scoreResult(second) > scoreResult(first) ? second : first;
    return { ...better, passes: 2 };
  } finally {
    progressListener = null;
  }
}

/** Reicht die Erkennungsgüte, oder lohnt sich ein zweiter Durchgang? */
function isConfident(result: OcrResult): boolean {
  return result.meanConfidence >= 86 && result.lines.length >= 3;
}

function scoreResult(result: OcrResult): number {
  const words = result.lines.reduce((sum, line) => sum + line.words.length, 0);
  return result.meanConfidence * Math.min(1, words / 8);
}

/** Ein einzelner Erkennungsdurchgang. */
async function recognizeOnce(image: HTMLCanvasElement, langs: string[]): Promise<OcrResult> {
  {
    const worker = await getWorker(langs);
    const { data } = await worker.recognize(image, {}, { blocks: true, text: true });

    const lines: OcrLine[] = [];
    for (const block of data.blocks ?? []) {
      for (const paragraph of block.paragraphs ?? []) {
        for (const line of paragraph.lines ?? []) {
          const words: OcrWord[] = (line.words ?? [])
            .map((w) => ({
              text: w.text.trim(),
              confidence: w.confidence,
              bbox: { ...w.bbox },
            }))
            .filter((w) => w.text.length > 0);
          if (words.length === 0) continue;
          lines.push({
            text: words.map((w) => w.text).join(' '),
            confidence: line.confidence,
            bbox: { ...line.bbox },
            words,
          });
        }
      }
    }

    // Sicherheitsnetz: Falls die Engine keine Blöcke liefert, wenigstens den
    // reinen Text zeilenweise verwenden (dann ohne Spaltenerkennung).
    if (lines.length === 0 && data.text) {
      const rawLines = data.text.split('\n').filter((l) => l.trim().length > 0);
      rawLines.forEach((text, i) => {
        lines.push({
          text: text.trim(),
          confidence: data.confidence ?? 60,
          bbox: { x0: 0, y0: i * 20, x1: image.width, y1: i * 20 + 18 },
          words: [],
        });
      });
    }

    lines.sort((a, b) => a.bbox.y0 - b.bbox.y0);

    const meanConfidence =
      lines.length > 0 ? lines.reduce((sum, l) => sum + l.confidence, 0) / lines.length : 0;

    return {
      lines,
      pageWidth: image.width,
      pageHeight: image.height,
      meanConfidence,
      rawText: data.text ?? lines.map((l) => l.text).join('\n'),
    };
  }
}
