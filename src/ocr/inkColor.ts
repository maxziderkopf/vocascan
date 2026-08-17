/**
 * Farbanalyse von Textzeilen.
 *
 * Hintergrund: Auf vielen Vokabelseiten stehen Beispielsätze, Merkkästen oder
 * Grammatikhinweise in einer anderen Farbe – häufig blau. Das sind genau die
 * Zeilen, die man nicht als Vokabel lernen will. Diese Datei misst im
 * Originalfoto, welche Farbe die Schrift einer Zeile hat, damit die App solche
 * Zeilen erkennen und auf Wunsch überspringen kann.
 *
 * Verfahren: Innerhalb der Zeilen-Bounding-Box werden nur die dunklen Pixel
 * betrachtet (also die Schrift, nicht das Papier). Von diesen wird die
 * Sättigung im HSV-Raum gemittelt. Schwarze und graue Schrift hat eine
 * Sättigung nahe null, farbige Schrift eine deutlich höhere.
 */
import type { BBox, InkColor } from '../types';

/** Ab dieser mittleren Sättigung gilt eine Zeile als farbig gedruckt. */
const SATURATION_THRESHOLD = 0.28;
/** So viele Farbpixel müssen mindestens vorhanden sein, sonst ist die Messung Rauschen. */
const MIN_INK_PIXELS = 25;

export const NEUTRAL_INK: InkColor = {
  colored: false,
  hue: 0,
  saturation: 0,
  name: 'schwarz',
};

/** RGB nach HSV – wir brauchen nur Farbton und Sättigung. */
function rgbToHueSaturation(r: number, g: number, b: number): { hue: number; saturation: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const saturation = max === 0 ? 0 : delta / max;

  let hue = 0;
  if (delta > 0) {
    if (max === r) hue = 60 * (((g - b) / delta) % 6);
    else if (max === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
  }
  if (hue < 0) hue += 360;
  return { hue, saturation };
}

/** Grobe deutsche Farbbezeichnung – für die Anzeige in der Prüfansicht. */
function hueName(hue: number): string {
  if (hue < 15 || hue >= 330) return 'rot';
  if (hue < 45) return 'orange';
  if (hue < 70) return 'gelb';
  if (hue < 160) return 'grün';
  if (hue < 200) return 'türkis';
  if (hue < 255) return 'blau';
  if (hue < 290) return 'violett';
  return 'pink';
}

/**
 * Mittelt Farbton und Sättigung der Schriftpixel innerhalb eines Rechtecks.
 *
 * Der Farbton wird über Einheitsvektoren gemittelt, nicht arithmetisch – sonst
 * käme bei Rot (Werte um 0° und um 360°) Grün heraus.
 */
export function analyzeInk(
  image: ImageData,
  bbox: BBox,
  imageWidth: number,
  imageHeight: number,
): InkColor {
  const x0 = Math.max(0, Math.floor(bbox.x0));
  const y0 = Math.max(0, Math.floor(bbox.y0));
  const x1 = Math.min(imageWidth - 1, Math.ceil(bbox.x1));
  const y1 = Math.min(imageHeight - 1, Math.ceil(bbox.y1));
  if (x1 <= x0 || y1 <= y0) return NEUTRAL_INK;

  const data = image.data;

  // 1. Durchgang: Helligkeitsverteilung im Rechteck bestimmen, um "Schrift"
  //    von "Papier" zu trennen. Eine feste Schwelle würde bei getöntem Papier
  //    oder hellblauer Schrift versagen.
  let minLuma = 255;
  let maxLuma = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * imageWidth + x) * 4;
      const luma = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
      if (luma < minLuma) minLuma = luma;
      if (luma > maxLuma) maxLuma = luma;
    }
  }
  if (maxLuma - minLuma < 25) return NEUTRAL_INK; // kein echter Kontrast -> leere Zeile

  // Schriftpixel = die dunkleren 35 % der Spannweite.
  const inkThreshold = minLuma + (maxLuma - minLuma) * 0.35;

  // 2. Durchgang: Farbe der Schriftpixel mitteln.
  let count = 0;
  let saturationSum = 0;
  let hueX = 0;
  let hueY = 0;

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * imageWidth + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const luma = (r * 299 + g * 587 + b * 114) / 1000;
      if (luma > inkThreshold) continue;

      const { hue, saturation } = rgbToHueSaturation(r, g, b);
      saturationSum += saturation;
      const rad = (hue * Math.PI) / 180;
      // Nach Sättigung gewichten: blasse Pixel sollen den Farbton nicht bestimmen.
      hueX += Math.cos(rad) * saturation;
      hueY += Math.sin(rad) * saturation;
      count++;
    }
  }

  if (count < MIN_INK_PIXELS) return NEUTRAL_INK;

  const saturation = saturationSum / count;
  let hue = (Math.atan2(hueY, hueX) * 180) / Math.PI;
  if (hue < 0) hue += 360;

  const colored = saturation >= SATURATION_THRESHOLD;
  return {
    colored,
    hue,
    saturation,
    name: colored ? hueName(hue) : 'schwarz',
  };
}

/**
 * Ordnet allen Zeilen ihre Schriftfarbe zu.
 * Das Farbbild muss dieselben Maße haben wie das Bild, aus dem die
 * Bounding-Boxen stammen – beide entstehen aus demselben entzerrten Canvas.
 */
export function analyzeLineColors<T extends { bbox: BBox }>(
  colorCanvas: HTMLCanvasElement,
  lines: T[],
): (T & { ink: InkColor })[] {
  const ctx = colorCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return lines.map((line) => ({ ...line, ink: NEUTRAL_INK }));

  const image = ctx.getImageData(0, 0, colorCanvas.width, colorCanvas.height);
  return lines.map((line) => ({
    ...line,
    ink: analyzeInk(image, line.bbox, colorCanvas.width, colorCanvas.height),
  }));
}
