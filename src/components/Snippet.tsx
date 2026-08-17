/**
 * Zeigt den Ausschnitt des Originalfotos, aus dem ein Eintrag stammt.
 *
 * Das ist der wichtigste Baustein für Vertrauen: Statt der App glauben zu
 * müssen, sieht man direkt nebeneinander, was auf dem Blatt steht und was die
 * App daraus gemacht hat. Fehler fallen dadurch sofort auf.
 *
 * Umgesetzt über CSS-Hintergrundpositionierung statt echtem Zuschneiden –
 * so wird das Foto nur einmal geladen, egal wie viele Einträge es gibt.
 */
import type { BBox } from '../types';

export function Snippet({
  photoUrl,
  bbox,
  photoWidth,
  photoHeight,
  height = 44,
}: {
  photoUrl: string;
  bbox: BBox;
  photoWidth: number;
  photoHeight: number;
  /** Anzeigehöhe in px. */
  height?: number;
}) {
  // Etwas Luft um die Zeile, damit Ober- und Unterlängen nicht abgeschnitten werden.
  const padY = (bbox.y1 - bbox.y0) * 0.25;
  const padX = 6;
  const cropX = Math.max(0, bbox.x0 - padX);
  const cropY = Math.max(0, bbox.y0 - padY);
  const cropW = Math.min(photoWidth - cropX, bbox.x1 - bbox.x0 + padX * 2);
  const cropH = Math.min(photoHeight - cropY, bbox.y1 - bbox.y0 + padY * 2);
  if (cropW <= 0 || cropH <= 0) return null;

  // So skalieren, dass der Ausschnitt exakt die gewünschte Höhe bekommt.
  const scale = height / cropH;

  return (
    <div
      className="snippet"
      style={{
        height,
        width: Math.round(cropW * scale),
        backgroundImage: `url(${photoUrl})`,
        backgroundSize: `${photoWidth * scale}px ${photoHeight * scale}px`,
        backgroundPosition: `-${cropX * scale}px -${cropY * scale}px`,
      }}
      role="img"
      aria-label="Ausschnitt aus dem Foto"
    />
  );
}
