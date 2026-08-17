/** Einstellungen: OCR-Sprachen, optionale KI, Lernumfang, Datenschutz-Hinweise. */
import { useState } from 'react';
import { LANGUAGES } from '../ocr/languages';
import { AI_MODELS } from '../ocr/ai';
import { resetOcr } from '../ocr/recognize';
import { updateSettings, useStore } from '../lib/store';
import { Notice, TopBar } from '../components/ui';
import type { Screen } from '../App';

export function Settings({ go }: { go: (screen: Screen) => void }) {
  const { settings } = useStore();
  const [showKey, setShowKey] = useState(false);

  function toggleOcrLang(code: string) {
    const active = settings.ocrLangs.includes(code);
    const next = active
      ? settings.ocrLangs.filter((l) => l !== code)
      : [...settings.ocrLangs, code];
    if (next.length === 0) return; // mindestens eine Sprache muss aktiv bleiben
    void updateSettings({ ocrLangs: next });
    void resetOcr(); // Worker neu aufbauen, damit die Modelle passen
  }

  return (
    <>
      <TopBar title="Einstellungen" onBack={() => go({ name: 'home' })} />
      <div className="screen">
        <section className="card">
          <h2>Erkennungssprachen</h2>
          <p className="muted" style={{ margin: '4px 0 12px' }}>
            Welche Sprachen stehen auf deinen Blättern? Je weniger aktiv sind, desto schneller und
            genauer läuft die Erkennung.
          </p>
          <div className="chip-row">
            {LANGUAGES.map((lang) => (
              <button
                key={lang.tesseract}
                className={`chip ${settings.ocrLangs.includes(lang.tesseract) ? 'active' : ''}`}
                onClick={() => toggleOcrLang(lang.tesseract)}
              >
                {lang.flag} {lang.label}
              </button>
            ))}
          </div>
          <p className="muted" style={{ marginTop: 10 }}>
            Jedes Sprachmodell wird beim ersten Mal einmalig heruntergeladen (ca. 2–5 MB) und danach
            offline gespeichert.
          </p>
        </section>

        <section className="card">
          <h2>Scan-Verhalten</h2>

          <div className="switch-row">
            <div>
              <div style={{ fontWeight: 600 }}>Farbige Zeilen überspringen</div>
              <p className="muted">
                Blaue oder farbig gedruckte Beispielsätze werden nach dem Scan automatisch
                ausgeblendet. In der Prüfansicht kannst du das jederzeit umschalten.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.ignoreColoredText}
              style={{ width: 22, height: 22, flex: 'none' }}
              onChange={(e) => void updateSettings({ ignoreColoredText: e.target.checked })}
            />
          </div>

          <div className="switch-row">
            <div>
              <div style={{ fontWeight: 600 }}>Gründlich scannen</div>
              <p className="muted">
                Bei unsicherem Ergebnis läuft automatisch ein zweiter Erkennungsdurchgang mit anderer
                Bildaufbereitung. Deutlich genauer, dauert dafür etwas länger.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.thoroughScan}
              style={{ width: 22, height: 22, flex: 'none' }}
              onChange={(e) => void updateSettings({ thoroughScan: e.target.checked })}
            />
          </div>
        </section>

        <section className="card">
          <h2>Lernrunden</h2>
          <div className="field" style={{ marginTop: 12 }}>
            <label className="label" htmlFor="session-size">
              Karten pro Runde: {settings.sessionSize}
            </label>
            <input
              id="session-size"
              type="range"
              min={5}
              max={50}
              step={5}
              value={settings.sessionSize}
              onChange={(e) => void updateSettings({ sessionSize: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="new-per-session">
              Neue Vokabeln pro Runde: {settings.newPerSession}
            </label>
            <input
              id="new-per-session"
              type="range"
              min={2}
              max={30}
              step={2}
              value={settings.newPerSession}
              onChange={(e) => void updateSettings({ newPerSession: Number(e.target.value) })}
            />
          </div>
          <div className="switch-row">
            <div>
              <div style={{ fontWeight: 600 }}>Großzügig bewerten</div>
              <p className="muted">
                Groß-/Kleinschreibung, Akzente, Artikel und kleine Tippfehler werden verziehen.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.lenientAnswers}
              style={{ width: 22, height: 22 }}
              onChange={(e) => void updateSettings({ lenientAnswers: e.target.checked })}
            />
          </div>
        </section>

        <section className="card">
          <h2>KI-Unterstützung (optional)</h2>
          <p className="muted" style={{ margin: '4px 0 12px' }}>
            Die App erkennt Vokabeln vollständig offline. Zusätzlich kann Claude das Foto
            strukturieren – das hilft bei ungewöhnlichen Layouts und Handschrift.
          </p>

          <div className="switch-row" style={{ borderTop: 'none', paddingTop: 0 }}>
            <div>
              <div style={{ fontWeight: 600 }}>Claude API verwenden</div>
              <p className="muted">Kostenpflichtig, benötigt Internet und einen eigenen Schlüssel.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.aiProvider === 'anthropic'}
              style={{ width: 22, height: 22 }}
              onChange={(e) =>
                void updateSettings({ aiProvider: e.target.checked ? 'anthropic' : 'off' })
              }
            />
          </div>

          {settings.aiProvider === 'anthropic' && (
            <>
              <div className="field" style={{ marginTop: 12 }}>
                <label className="label" htmlFor="api-key">
                  API-Schlüssel
                </label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    id="api-key"
                    className="input"
                    type={showKey ? 'text' : 'password'}
                    value={settings.aiApiKey}
                    placeholder="sk-ant-…"
                    autoComplete="off"
                    onChange={(e) => void updateSettings({ aiApiKey: e.target.value })}
                  />
                  <button className="icon-btn" onClick={() => setShowKey((v) => !v)} aria-label="Schlüssel anzeigen">
                    {showKey ? '🙈' : '👁'}
                  </button>
                </div>
              </div>

              <div className="field">
                <label className="label" htmlFor="ai-model">
                  Modell
                </label>
                <select
                  id="ai-model"
                  className="select"
                  value={settings.aiModel}
                  onChange={(e) => void updateSettings({ aiModel: e.target.value })}
                >
                  {AI_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <p className="muted" style={{ marginTop: 6 }}>
                  {AI_MODELS.find((m) => m.id === settings.aiModel)?.hint}
                </p>
              </div>

              <Notice>
                <strong>Was wird übertragen?</strong> Das aufbereitete Foto deiner Vokabelliste und
                der lokal erkannte Text gehen an <code>api.anthropic.com</code>, damit Claude die
                Paare bildet. Der Schlüssel bleibt nur auf diesem Gerät. Fotos werden von der App
                nirgends dauerhaft gespeichert. Es gibt kein kostenloses Kontingent – pro Scan
                fallen typischerweise wenige Cent an.
              </Notice>
            </>
          )}
        </section>

        <section className="card">
          <h2>Datenschutz</h2>
          <ul className="muted" style={{ margin: '10px 0 0', paddingLeft: 20, lineHeight: 1.7 }}>
            <li>Fotos werden nur im Arbeitsspeicher verarbeitet und nicht gespeichert.</li>
            <li>Lernsets und Fortschritt liegen ausschließlich lokal in diesem Browser.</li>
            <li>Ohne KI-Option verlässt kein einziges Byte dein Gerät.</li>
            <li>Es gibt keine Konten, kein Tracking und keine Werbung.</li>
          </ul>
        </section>

        <p className="muted" style={{ textAlign: 'center' }}>
          VocaScan · lokal gespeichert · Version 0.1
        </p>
      </div>
    </>
  );
}
