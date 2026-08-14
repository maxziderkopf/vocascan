/**
 * Scan-Bildschirm: Foto -> Vorverarbeitung -> OCR -> Parser (-> optional KI).
 * Der komplette Standardweg läuft lokal auf dem Gerät und braucht kein Internet.
 */
import { useRef, useState } from 'react';
import type { ParseResult } from '../types';
import { prepareImage } from '../ocr/imagePrep';
import { recognize } from '../ocr/recognize';
import { parseVocabulary } from '../ocr/parser';
import { AiError, structureWithAi } from '../ocr/ai';
import { useStore } from '../lib/store';
import { Loading, Notice, TopBar } from '../components/ui';
import type { Screen } from '../App';

type Phase = 'idle' | 'preparing' | 'ocr' | 'ai' | 'error';

export interface ScanOutcome {
  result: ParseResult;
  previewUrl: string;
  addToSetId?: string;
  qualityWarnings: string[];
  aiNotice?: string;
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

      // 2. Texterkennung
      setPhase('ocr');
      const ocr = await recognize(prepared.canvas, settings.ocrLangs, (p) => {
        setStatusLabel(p.label);
        setProgress(Math.max(0.1, p.progress));
      });

      // 3. Struktur erkennen – lokal
      let result = parseVocabulary(ocr);
      let aiNotice: string | undefined;

      // 4. Optional: KI zur besseren Strukturierung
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

      const previewUrl = prepared.preview.toDataURL('image/jpeg', 0.7);
      setPhase('idle');
      setProgress(0);
      onDone({
        result,
        previewUrl,
        addToSetId,
        qualityWarnings: prepared.quality.warnings,
        aiNotice,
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
