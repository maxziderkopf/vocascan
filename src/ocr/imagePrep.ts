/**
 * Bildvorverarbeitung vor der Texterkennung.
 *
 * Ziel: robuste Erkennung auch bei schräg fotografierten Seiten, Schatten,
 * schlechter Beleuchtung und kleiner Schrift. Ablauf:
 *
 *   1. Skalieren   – zu große Fotos verkleinern, zu kleine hochskalieren
 *   2. Graustufen  – Farbe hilft dem OCR nicht
 *   3. Qualität messen – Schärfe (Laplace-Varianz) und Kontrast
 *   4. Entzerren   – Schräglage über Projektionsprofile schätzen und rotieren
 *   5. Binarisieren – adaptive Schwelle (Bradley/Sauvola-artig) gegen Schatten
 *
 * Alles läuft lokal im Browser auf einem <canvas>; nichts wird hochgeladen.
 */
import type { ImageQuality } from '../types';

/** Zielgröße der langen Kante. Groß genug für kleine Schrift, klein genug für Tempo. */
const TARGET_LONG_EDGE = 2200;
/**
 * Kleine Fotos werden hochskaliert: Tesseract braucht ungefähr 30 px
 * Zeilenhöhe, um zuverlässig zu lesen. Lieber rechnen als raten.
 */
const MIN_LONG_EDGE = 1600;

export interface PreparedImage {
  /** Binarisiertes Bild für die Texterkennung (erster Durchgang). */
  canvas: HTMLCanvasElement;
  /**
   * Kontrastnormalisierte Graustufen für einen zweiten Durchgang. Bei manchen
   * Fotos – dünne Schrift, Raster, farbiger Hintergrund – liest Tesseract auf
   * dieser Variante deutlich besser als auf dem harten Schwarz-Weiß-Bild.
   */
  grayCanvas: HTMLCanvasElement;
  /** Entzerrtes Farbbild – Grundlage für Vorschau und Farbanalyse. */
  preview: HTMLCanvasElement;
  quality: ImageQuality;
}

export async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Bild konnte nicht gelesen werden.'));
      img.src = url;
    });
    // decode() stellt sicher, dass das Bild wirklich zeichenbar ist (Safari).
    if ('decode' in img) {
      try {
        await img.decode();
      } catch {
        /* manche Browser werfen hier trotz geladenem Bild – ignorieren */
      }
    }
    return img;
  } finally {
    // Erst nach dem Zeichnen freigeben – das übernimmt der Aufrufer indirekt,
    // weil wir das Bild sofort in ein Canvas kopieren.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function ctx2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas wird von diesem Browser nicht unterstützt.');
  return ctx;
}

/** Bild auf eine sinnvolle Arbeitsgröße bringen. */
function scaleToWorkingSize(img: HTMLImageElement): HTMLCanvasElement {
  const long = Math.max(img.naturalWidth, img.naturalHeight);
  let factor = 1;
  if (long > TARGET_LONG_EDGE) factor = TARGET_LONG_EDGE / long;
  else if (long < MIN_LONG_EDGE) factor = Math.min(3, MIN_LONG_EDGE / long);

  const canvas = makeCanvas(img.naturalWidth * factor, img.naturalHeight * factor);
  const ctx = ctx2d(canvas);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Kontrastnormalisierung: Der Grauwertbereich wird auf das 2.–98.-Perzentil
 * gestreckt. Das hebt blasse oder dünn gedruckte Schrift an, ohne sie – anders
 * als eine harte Schwelle – aufzulösen.
 */
function normalizeContrast(
  gray: Uint8ClampedArray,
  w: number,
  h: number,
): HTMLCanvasElement {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) histogram[gray[i]]++;

  const total = gray.length;
  const lowCut = total * 0.02;
  const highCut = total * 0.98;
  let low = 0;
  let high = 255;
  let running = 0;
  for (let v = 0; v < 256; v++) {
    running += histogram[v];
    if (running >= lowCut) {
      low = v;
      break;
    }
  }
  running = 0;
  for (let v = 0; v < 256; v++) {
    running += histogram[v];
    if (running >= highCut) {
      high = v;
      break;
    }
  }
  if (high - low < 24) {
    low = 0;
    high = 255; // zu flaches Histogramm – lieber nichts verschlimmbessern
  }

  const scale = 255 / (high - low);
  const out = new Uint8ClampedArray(gray.length);
  for (let i = 0; i < gray.length; i++) {
    out[i] = Math.min(255, Math.max(0, (gray[i] - low) * scale));
  }
  return grayToCanvas(out, w, h);
}

function toGray(canvas: HTMLCanvasElement): { gray: Uint8ClampedArray; w: number; h: number } {
  const { width: w, height: h } = canvas;
  const data = ctx2d(canvas).getImageData(0, 0, w, h).data;
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    // Luma-Gewichtung (ITU-R BT.601)
    gray[p] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
  }
  return { gray, w, h };
}

/** Varianz des Laplace-Filters: kleiner Wert = unscharfes Bild. */
function sharpnessScore(gray: Uint8ClampedArray, w: number, h: number): number {
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

function contrastScore(gray: Uint8ClampedArray): number {
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < gray.length; i++) {
    sum += gray[i];
    sumSq += gray[i] * gray[i];
  }
  const mean = sum / gray.length;
  return Math.sqrt(Math.max(0, sumSq / gray.length - mean * mean));
}

/** Integralbild für schnelle Fenster-Mittelwerte. */
function integralImage(gray: Uint8ClampedArray, w: number, h: number): Float64Array {
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += gray[y * w + x];
      integral[(y + 1) * (w + 1) + (x + 1)] = integral[y * (w + 1) + (x + 1)] + rowSum;
    }
  }
  return integral;
}

/**
 * Adaptive Binarisierung nach Bradley/Roth: ein Pixel wird schwarz, wenn es
 * deutlich dunkler ist als der lokale Mittelwert. Das entfernt Schatten und
 * ungleichmäßige Beleuchtung, die eine globale Schwelle ruinieren würden.
 */
function adaptiveThreshold(
  gray: Uint8ClampedArray,
  w: number,
  h: number,
  windowFraction = 1 / 14,
  tolerance = 0.86,
): Uint8ClampedArray {
  const integral = integralImage(gray, w, h);
  const half = Math.max(6, Math.floor((w * windowFraction) / 2));
  const out = new Uint8ClampedArray(w * h);

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(h - 1, y + half);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(w - 1, x + half);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * (w + 1) + (x1 + 1)] -
        integral[y0 * (w + 1) + (x1 + 1)] -
        integral[(y1 + 1) * (w + 1) + x0] +
        integral[y0 * (w + 1) + x0];
      const mean = sum / count;
      out[y * w + x] = gray[y * w + x] < mean * tolerance ? 0 : 255;
    }
  }
  return out;
}

/**
 * Schräglage schätzen: Wir drehen ein stark verkleinertes Binärbild gedanklich
 * um verschiedene Winkel und suchen den Winkel, bei dem die Zeilen am
 * "schärfsten" sind – gemessen an der Varianz der Zeilensummen. Bei geradem
 * Text sind Zeilen und Zwischenräume klar getrennt, die Varianz ist maximal.
 */
function estimateSkew(binary: Uint8ClampedArray, w: number, h: number): number {
  // Kleines Arbeitsbild reicht völlig und ist ~20x schneller.
  const scale = Math.min(1, 600 / Math.max(w, h));
  const sw = Math.max(2, Math.round(w * scale));
  const sh = Math.max(2, Math.round(h * scale));
  const small = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const sy = Math.min(h - 1, Math.floor(y / scale));
    for (let x = 0; x < sw; x++) {
      const sx = Math.min(w - 1, Math.floor(x / scale));
      small[y * sw + x] = binary[sy * w + sx] === 0 ? 1 : 0; // 1 = Tinte
    }
  }

  const cx = sw / 2;
  const cy = sh / 2;
  let bestAngle = 0;
  let bestScore = -1;

  for (let deg = -8; deg <= 8; deg += 0.5) {
    const rad = (deg * Math.PI) / 180;
    const sin = Math.sin(rad);
    const cos = Math.cos(rad);
    const profile = new Float64Array(sh);
    for (let y = 0; y < sh; y++) {
      const dy = y - cy;
      for (let x = 0; x < sw; x++) {
        if (small[y * sw + x] === 0) continue;
        const dx = x - cx;
        const ry = Math.round(cy + dx * sin + dy * cos);
        if (ry >= 0 && ry < sh) profile[ry] += 1;
      }
    }
    // Score = Summe quadrierter Differenzen benachbarter Zeilen.
    let score = 0;
    for (let y = 1; y < sh; y++) {
      const d = profile[y] - profile[y - 1];
      score += d * d;
    }
    if (score > bestScore) {
      bestScore = score;
      bestAngle = deg;
    }
  }
  // Der Suchwinkel ist die nötige Gegendrehung; zurückgegeben wird die
  // tatsächliche Schräglage der Seite (positiv = im Uhrzeigersinn verdreht).
  return -bestAngle;
}

/** Dreht das Bild um `deg` Grad zurück (deg = gemessene Schräglage der Seite). */
function rotateCanvas(source: HTMLCanvasElement, deg: number): HTMLCanvasElement {
  if (Math.abs(deg) < 0.25) return source;
  const rad = (-deg * Math.PI) / 180;
  const { width: w, height: h } = source;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const nw = Math.ceil(w * cos + h * sin);
  const nh = Math.ceil(w * sin + h * cos);
  const out = makeCanvas(nw, nh);
  const ctx = ctx2d(out);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, nw, nh);
  ctx.translate(nw / 2, nh / 2);
  ctx.rotate(rad);
  ctx.drawImage(source, -w / 2, -h / 2);
  return out;
}

function grayToCanvas(pixels: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement {
  const canvas = makeCanvas(w, h);
  const ctx = ctx2d(canvas);
  const imageData = ctx.createImageData(w, h);
  for (let p = 0, i = 0; p < pixels.length; p++, i += 4) {
    imageData.data[i] = pixels[p];
    imageData.data[i + 1] = pixels[p];
    imageData.data[i + 2] = pixels[p];
    imageData.data[i + 3] = 255;
  }
  ctx.putImageData(imageData, 0, 0);
  return canvas;
}

/**
 * Komplette Aufbereitung eines Fotos.
 * Gibt zusätzlich Qualitätshinweise zurück, damit die App den Nutzer warnen kann,
 * statt stillschweigend falsche Vokabeln zu erzeugen.
 */
export async function prepareImage(file: Blob): Promise<PreparedImage> {
  const img = await loadImage(file);
  const scaled = scaleToWorkingSize(img);

  const first = toGray(scaled);
  const sharpness = sharpnessScore(first.gray, first.w, first.h);
  const contrast = contrastScore(first.gray);

  // Entzerren auf Basis einer schnellen Vor-Binarisierung.
  const preBinary = adaptiveThreshold(first.gray, first.w, first.h);
  const skewDeg = estimateSkew(preBinary, first.w, first.h);
  const preview = rotateCanvas(scaled, skewDeg);

  // Nach dem Drehen erneut binarisieren – sonst hätten wir Interpolationsartefakte
  // aus einer gedrehten Schwarz-Weiß-Maske.
  const second = toGray(preview);
  const binary = adaptiveThreshold(second.gray, second.w, second.h);
  const canvas = grayToCanvas(binary, second.w, second.h);
  const grayCanvas = normalizeContrast(second.gray, second.w, second.h);

  const warnings: string[] = [];
  if (sharpness < 60) warnings.push('Das Foto wirkt unscharf – halte die Kamera ruhiger.');
  if (contrast < 28) warnings.push('Wenig Kontrast – sorge für gleichmäßigeres Licht.');
  if (Math.abs(skewDeg) > 4)
    warnings.push(`Die Seite war um ${skewDeg.toFixed(1)}° schräg – wurde automatisch gerade gedreht.`);
  if (Math.max(scaled.width, scaled.height) < 900)
    warnings.push('Die Auflösung ist niedrig – gehe näher an das Blatt heran.');

  return { canvas, grayCanvas, preview, quality: { sharpness, contrast, skewDeg, warnings } };
}
