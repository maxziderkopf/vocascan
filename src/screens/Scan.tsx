/**
 * Scan-Bildschirm: Foto -> Vorverarbeitung -> OCR -> Parser (-> optional KI).
 * Der komplette Standardweg läuft lokal auf dem Gerät und braucht kein Internet.
 */
import { useRef, useState } from 'react';
import type { ParseResult } from '../types';
import { prepareImage } from '../ocr/imagePrep';
import { recognizeBest } from '../ocr/recognize';
import { analyzeLineColors } from '../ocr/inkColor';
import { parseVocabulary } from '../ocr/parser';
import { AiError, structureWithAi } from '../ocr/ai';
import { useStore } from '../lib/store';
import { Loading, Notice, TopBar } from '../components/ui';
import type { Screen } from '../App';

type Phase = 'idle' | 'preparing' | 'ocr' | 'ai' | 'error';

export interface ScanOutcome {
  /** Ergebnis ohne farbige Zeilen (Beispielsätze o. Ä. herausgefiltert). */
  result: ParseResult;
  /**
   * Ergebnis mit allen Zeilen. Beide werden vorab berechnet, damit der
   * Schalter in der Prüfansicht ohne erneutes Scannen umschalten kann.
   */
  resultWithColored: ParseResult;
  /** Wie viele farbige Zeilen gefunden wurden. */
  coloredCount: number;
  previewUrl: string;
  /** Maße des Vorschaubilds – nötig, um Bildausschnitte korrekt zu positionieren. */
  previewWidth: number;
  previewHeight: number;
  addToSetId?: string;
  qualityWarnings: string[];
  aiNotice?: string;
  /** Anzahl der Erkennungsdurchgänge (2 = die App hat nachgebessert). */
  passes: number;
}

export function Scan({
  go,
  onDone,
  addToSetId,
}: {
  go: (screen: Screen) => void;
  onDone: (outcome: ScanOutcome) => void;
  addToSetId?: string;
}) {
  const { settings, sets } = useStore();
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState(0);
  const [statusLabel, setStatusLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);

  const targetSet = addToSetId ? sets.find((s) => s.id === addToSetId) : undefined;
  const aiEnabled = settings.aiProvider === 'anthropic' && settings.aiApiKey.trim().length > 0;

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError(null);

    try {
      // 1. Bild aufbereiten (entzerren, binarisieren, Qualität messen)
      setPhase('preparing');
      setStatusLabel('Foto wird aufbereitet …');
      setProgress(0.1);
      const prepared = await prepareImage(file);

      // 2. Texterkennung – bei unsicherem Ergebnis automatisch ein zweiter Durchgang
      setPhase('ocr');
      const rawOcr = await recognizeBest(
        prepared.canvas,
        prepared.grayCanvas,
        settings.ocrLangs,
        { thorough: settings.thoroughScan },
        (p) => {
          setStatusLabel(p.label);
          setProgress(Math.max(0.1, p.progress));
        },
      );

      // 3. Schriftfarbe je Zeile im Originalfoto messen (blaue Beispielsätze usw.)
      setStatusLabel('Textfarben werden geprüft …');
      const ocr = { ...rawOcr, lines: analyzeLineColors(prepared.preview, rawOcr.lines) };

      // 4. Struktur erkennen – lokal, einmal ohne und einmal mit farbigen Zeilen
      let result = parseVocabulary(ocr, { skipColored: true });
      const resultWithColored = parseVocabulary(ocr, { skipColored: false });
      const coloredCount = ocr.lines.filter((l) => l.ink?.colored).length;
      let aiNotice: string | undefined;

      // 5. Optional: KI zur besseren Strukturierung
      if (aiEnabled) {
        setPhase('ai');
        setStatusLabel('Claude strukturiert die Vokabeln …');
        setProgress(0.6);
        try {
          const aiResult = await structureWithAi({
            apiKey: settings.aiApiKey,
            model: settings.aiModel,
            image: prepared.preview,
            ocr,
          });
          if (aiResult.entries.length >= Math.max(1, result.entries.length * 0.6)) {
            result = aiResult;
            aiNotice = 'Die Vokabeln wurden von Claude strukturiert.';
          } else {
            aiNotice = 'Die KI lieferte weniger Einträge – das lokale Ergebnis wurde behalten.';
          }
        } catch (err) {
          const message = err instanceof AiError ? err.message : 'KI-Aufruf fehlgeschlagen.';
          aiNotice = `KI nicht verwendet: ${message} Es wird das lokale Ergebnis angezeigt.`;
        }
      }

      const previewUrl = prepared.preview.toDataURL('image/jpeg', 0.72);
      setPhase('idle');
      setProgress(0);
      onDone({
        result,
        resultWithColored,
        coloredCount,
        previewUrl,
        previewWidth: prepared.preview.width,
        previewHeight: prepared.preview.height,
        addToSetId,
        qualityWarnings: prepared.quality.warnings,
        aiNotice,
        passes: rawOcr.passes ?? 1,
      });
    } catch (err) {
      setPhase('error');
      setError(err instanceof Error ? err.message : 'Unbekannter Fehler beim Scannen.');
    }
  }

  const busy = phase === 'preparing' || phase === 'ocr' || phase === 'ai';

  return (
    <>
      <TopBar title={targetSet ? `Zu „${targetSet.name}" hinzufügen` : 'Vokabeln scannen'} onBack={() => go({ name: 'home' })} />
      <div className="screen">
        {busy ? (
          <Loading label={statusLabel} progress={progress} />
        ) : (
          <>
            <section className="card">
              <h2>So funktioniert's</h2>
              <ol className="muted" style={{ margin: '10px 0 0', paddingLeft: 20, lineHeight: 1.8 }}>
                <li>Blatt flach hinlegen, gutes Licht</li>
                <li>Möglichst gerade von oben fotografieren</li>
                <li>Nur die Vokabelliste ins Bild nehmen</li>
              </ol>
            </section>

            {error && <Notice kind="bad">{error}</Notice>}

            <button className="btn" onClick={() => cameraInput.current?.click()}>
              📷 Foto aufnehmen
            </button>
            <button className="btn secondary" onClick={() => galleryInput.current?.click()}>
              🖼️ Bild aus Galerie wählen
            </button>

            <input
              ref={cameraInput}
              className="sr-only"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => {
                void handleFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <input
              ref={galleryInput}
              className="sr-only"
              type="file"
              accept="image/*"
              onChange={(e) => {
                void handleFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />

            <Notice kind="info">
              {aiEnabled ? (
                <>
                  <strong>KI-Unterstützung ist aktiv.</strong> Das Foto wird zur Strukturierung an die
                  Claude API gesendet – dafür ist Internet nötig und es entstehen Kosten. Ohne
                  Verbindung erkennt die App weiterhin lokal.
                </>
              ) : (
                <>
                  <strong>Alles läuft offline auf deinem Gerät.</strong> Nur beim allerersten Scan lädt
                  die App einmalig das Sprachmodell herunter.
                </>
              )}
            </Notice>

            <details className="details">
              <summary>Erkennungssprachen: {settings.ocrLangs.join(' + ')}</summary>
              <p className="muted" style={{ marginTop: 8 }}>
                Passen die Sprachen nicht zu deinem Blatt, ändere sie in den Einstellungen. Weniger
                Sprachen bedeuten schnellere und meist genauere Erkennung.
              </p>
              <button className="btn ghost small" onClick={() => go({ name: 'settings' })}>
                Zu den Einstellungen
              </button>
            </details>
          </>
        )}
      </div>
    </>
  );
}
