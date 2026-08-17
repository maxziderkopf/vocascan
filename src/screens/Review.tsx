/**
 * Prüfansicht nach dem Scan.
 *
 * Leitgedanke: Nichts wird blind übernommen, und der Nutzer muss der App nicht
 * glauben. Zu jedem Eintrag steht der echte Bildausschnitt aus dem Foto – man
 * sieht also direkt nebeneinander, was auf dem Blatt steht und was die App
 * daraus gemacht hat. Unsichere Einträge stehen oben und sind markiert.
 *
 * Zusätzlich lassen sich farbig gedruckte Zeilen (blaue Beispielsätze,
 * Merkkästen) mit einem Schalter ausblenden – auf Vokabelseiten ist genau das
 * meist der Text, den man nicht lernen muss.
 */
import { useMemo, useState } from 'react';
import type { DraftEntry, LangCode } from '../types';
import { LANGUAGES, langFlag, langLabel } from '../ocr/languages';
import {
  addEntriesToSet,
  createFolder,
  createSetFromEntries,
  useStore,
} from '../lib/store';
import { Notice, TopBar } from '../components/ui';
import { Snippet } from '../components/Snippet';
import { uid } from '../lib/util';
import type { Screen } from '../App';
import type { ScanOutcome } from './Scan';

export function Review({
  outcome,
  go,
}: {
  outcome: ScanOutcome;
  go: (screen: Screen) => void;
}) {
  const { sets, folders, settings } = useStore();
  const targetSet = outcome.addToSetId ? sets.find((s) => s.id === outcome.addToSetId) : undefined;

  const [hideColored, setHideColored] = useState(settings.ignoreColoredText);
  const activeResult = hideColored ? outcome.result : outcome.resultWithColored;

  const [entries, setEntries] = useState<DraftEntry[]>(() => sortForReview(activeResult.entries));
  const [srcLang, setSrcLang] = useState<LangCode>(targetSet?.srcLang ?? outcome.result.srcLang);
  const [dstLang, setDstLang] = useState<LangCode>(targetSet?.dstLang ?? outcome.result.dstLang);
  const [name, setName] = useState(() => suggestName(outcome.result.srcLang, outcome.result.dstLang));
  const [folderId, setFolderId] = useState<string | null>(targetSet?.folderId ?? null);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [showPhotos, setShowPhotos] = useState(true);
  const [showPreview, setShowPreview] = useState(false);
  const [saving, setSaving] = useState(false);

  const visibleEntries = entries;
  const reviewCount = useMemo(() => entries.filter((e) => e.needsReview).length, [entries]);
  const validCount = useMemo(
    () => entries.filter((e) => e.term.trim() && e.translation.trim()).length,
    [entries],
  );

  /**
   * Beim Umschalten wird komplett neu zugeordnet – farbige Zeilen beeinflussen
   * die Paarbildung, deshalb genügt reines Ein-/Ausblenden nicht.
   */
  function toggleColored(next: boolean) {
    setHideColored(next);
    const source = next ? outcome.result : outcome.resultWithColored;
    setEntries(sortForReview(source.entries));
  }

  /** Die häufigste Farbe – für einen sprechenden Hinweis ("Blaue Zeilen ausblenden"). */
  const dominantColorName = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of outcome.resultWithColored.entries) {
      if (!entry.ink?.colored) continue;
      counts.set(entry.ink.name, (counts.get(entry.ink.name) ?? 0) + 1);
    }
    let best = '';
    let bestCount = 0;
    for (const [key, count] of counts) {
      if (count > bestCount) {
        best = key;
        bestCount = count;
      }
    }
    return best;
  }, [outcome.resultWithColored]);

  function patch(id: string, field: 'term' | 'translation', value: string) {
    setEntries((list) =>
      list.map((e) =>
        e.id === id ? { ...e, [field]: value, needsReview: false, reviewReason: undefined } : e,
      ),
    );
  }

  function remove(id: string) {
    setEntries((list) => list.filter((e) => e.id !== id));
  }

  function acceptAll() {
    setEntries((list) => list.map((e) => ({ ...e, needsReview: false, reviewReason: undefined })));
  }

  function addEmpty() {
    setEntries((list) => [
      ...list,
      {
        id: uid('e'),
        term: '',
        translation: '',
        confidence: 1,
        needsReview: false,
        source: 'separator',
      },
    ]);
  }

  async function handleCreateFolder() {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    const folder = await createFolder(trimmed);
    setFolderId(folder.id);
    setNewFolderName('');
    setCreatingFolder(false);
  }

  async function save() {
    // Nur was sichtbar ist, wird übernommen – ausgeblendete farbige Zeilen bleiben draußen.
    const clean = visibleEntries
      .map((e) => ({ ...e, term: e.term.trim(), translation: e.translation.trim() }))
      .filter((e) => e.term && e.translation);
    if (clean.length === 0) return;

    setSaving(true);
    try {
      if (targetSet) {
        const added = await addEntriesToSet(targetSet.id, clean);
        go({ name: 'setDetail', setId: targetSet.id, flash: `${added} Vokabeln hinzugefügt` });
      } else {
        const set = await createSetFromEntries({ name, srcLang, dstLang, entries: clean, folderId });
        go({ name: 'setDetail', setId: set.id, flash: 'Lernset erstellt' });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <TopBar title="Erkennung prüfen" onBack={() => go({ name: 'scan' })} />
      <div className="screen">
        {outcome.qualityWarnings.map((w) => (
          <Notice key={w}>{w}</Notice>
        ))}
        {activeResult.warnings.map((w) => (
          <Notice key={w}>{w}</Notice>
        ))}
        {outcome.aiNotice && <Notice kind="info">{outcome.aiNotice}</Notice>}

        {entries.length === 0 ? (
          <>
            <Notice kind="bad">
              Es konnten keine Vokabeln erkannt werden. Versuche ein neues Foto mit besserem Licht,
              oder trage die Vokabeln manuell ein.
            </Notice>
            <button className="btn" onClick={() => go({ name: 'scan' })}>
              📷 Neues Foto
            </button>
            <button className="btn secondary" onClick={addEmpty}>
              ✏️ Vokabel manuell hinzufügen
            </button>
          </>
        ) : (
          <>
            <section className="card">
              <div className="section-title" style={{ marginBottom: 12 }}>
                <h2>{validCount} Vokabeln erkannt</h2>
                <span className={`badge ${reviewCount > 0 ? 'warn' : 'ok'}`}>
                  {reviewCount > 0 ? `${reviewCount} prüfen` : 'alles klar'}
                </span>
              </div>

              {!targetSet && (
                <>
                  <div className="field" style={{ marginBottom: 12 }}>
                    <label className="label" htmlFor="set-name">
                      Name des Lernsets
                    </label>
                    <input
                      id="set-name"
                      className="input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="z. B. Englisch Kapitel 5"
                    />
                  </div>

                  <div className="field" style={{ marginBottom: 12 }}>
                    <label className="label" htmlFor="folder-select">
                      Ordner
                    </label>
                    {creatingFolder ? (
                      <div style={{ display: 'flex', gap: 8 }}>
                        <input
                          className="input"
                          autoFocus
                          value={newFolderName}
                          placeholder="z. B. Englisch Test 12.03."
                          onChange={(e) => setNewFolderName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleCreateFolder();
                            if (e.key === 'Escape') setCreatingFolder(false);
                          }}
                        />
                        <button
                          className="btn small"
                          disabled={!newFolderName.trim()}
                          onClick={() => void handleCreateFolder()}
                        >
                          OK
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: 8 }}>
                        <select
                          id="folder-select"
                          className="select"
                          value={folderId ?? ''}
                          onChange={(e) => setFolderId(e.target.value || null)}
                        >
                          <option value="">Kein Ordner</option>
                          {folders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                        <button
                          className="btn secondary small"
                          onClick={() => setCreatingFolder(true)}
                          aria-label="Neuen Ordner anlegen"
                        >
                          + Neu
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}

              <div style={{ display: 'flex', gap: 10 }}>
                <div className="field" style={{ flex: 1 }}>
                  <label className="label" htmlFor="src-lang">
                    Von
                  </label>
                  <select
                    id="src-lang"
                    className="select"
                    value={srcLang}
                    disabled={Boolean(targetSet)}
                    onChange={(e) => setSrcLang(e.target.value as LangCode)}
                  >
                    <option value="unknown">🌐 Unbekannt</option>
                    {LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.flag} {l.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label className="label" htmlFor="dst-lang">
                    Nach
                  </label>
                  <select
                    id="dst-lang"
                    className="select"
                    value={dstLang}
                    disabled={Boolean(targetSet)}
                    onChange={(e) => setDstLang(e.target.value as LangCode)}
                  >
                    <option value="unknown">🌐 Unbekannt</option>
                    {LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.flag} {l.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="muted" style={{ marginTop: 8 }}>
                Automatisch erkannt: {langFlag(outcome.result.srcLang)} {langLabel(outcome.result.srcLang)} →{' '}
                {langFlag(outcome.result.dstLang)} {langLabel(outcome.result.dstLang)} · Layout:{' '}
                {methodLabel(outcome.result.method)}
                {outcome.passes > 1 && ' · zweiter Durchgang zur Sicherheit'}
              </p>
            </section>

            {/* Farbige Zeilen: das gewünschte Ausblenden von Beispielsätzen */}
            {outcome.coloredCount > 0 && (
              <section className="card tight">
                <div className="switch-row" style={{ borderTop: 'none', padding: 0 }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {dominantColorName ? `${capitalize(dominantColorName)}e` : 'Farbige'} Zeilen
                      überspringen
                    </div>
                    <p className="muted">
                      {outcome.coloredCount} Zeilen sind farbig gedruckt – meist Beispielsätze, die
                      man nicht lernen muss.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={hideColored}
                    style={{ width: 22, height: 22, flex: 'none' }}
                    onChange={(e) => toggleColored(e.target.checked)}
                    aria-label="Farbige Zeilen überspringen"
                  />
                </div>
              </section>
            )}

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {reviewCount > 0 && (
                <button className="btn secondary small" style={{ flex: 1 }} onClick={acceptAll}>
                  ✓ Alle übernehmen
                </button>
              )}
              <button
                className="btn secondary small"
                style={{ flex: 1 }}
                onClick={() => setShowPhotos((v) => !v)}
              >
                {showPhotos ? '🙈 Foto-Ausschnitte aus' : '🔍 Foto-Ausschnitte an'}
              </button>
            </div>

            <div className="list">
              {visibleEntries.map((entry) => (
                <div key={entry.id} className={`entry ${entry.needsReview ? 'review' : ''}`}>
                  {showPhotos && entry.bbox && (
                    <div className="entry-snippet">
                      <Snippet
                        photoUrl={outcome.previewUrl}
                        bbox={entry.bbox}
                        photoWidth={outcome.previewWidth}
                        photoHeight={outcome.previewHeight}
                      />
                    </div>
                  )}
                  <div className="entry-fields">
                    <input
                      value={entry.term}
                      onChange={(e) => patch(entry.id, 'term', e.target.value)}
                      placeholder={langLabel(srcLang)}
                      aria-label="Begriff"
                      autoComplete="off"
                      autoCapitalize="off"
                    />
                    <input
                      value={entry.translation}
                      onChange={(e) => patch(entry.id, 'translation', e.target.value)}
                      placeholder={langLabel(dstLang)}
                      aria-label="Übersetzung"
                      autoComplete="off"
                      autoCapitalize="off"
                    />
                  </div>
                  <button
                    className="icon-btn"
                    onClick={() => remove(entry.id)}
                    aria-label="Eintrag löschen"
                  >
                    🗑
                  </button>
                  <div className="entry-meta">
                    {entry.needsReview && (
                      <span className="badge warn">⚠ {entry.reviewReason ?? 'Bitte prüfen'}</span>
                    )}
                    {!entry.needsReview && (
                      <span className="badge ok">{Math.round(entry.confidence * 100)} % sicher</span>
                    )}
                    {entry.ink?.colored && (
                      <span className="badge info">{entry.ink.name} gedruckt</span>
                    )}
                    {entry.note && <span className="badge">{entry.note}</span>}
                  </div>
                </div>
              ))}
            </div>

            <button className="btn ghost" onClick={addEmpty}>
              + Vokabel hinzufügen
            </button>

            <details className="details">
              <summary>Ganzes Foto und nicht verwendete Zeilen anzeigen</summary>
              <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <button className="btn secondary small" onClick={() => setShowPreview((v) => !v)}>
                  {showPreview ? 'Foto ausblenden' : 'Foto anzeigen'}
                </button>
                {showPreview && (
                  <img className="preview-img" src={outcome.previewUrl} alt="Aufgenommenes Foto" />
                )}
                {outcome.result.ignoredLines.length > 0 && (
                  <div>
                    <p className="label">Nicht als Vokabel gewertet</p>
                    <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>
                      {outcome.result.ignoredLines.slice(0, 20).join('\n')}
                    </p>
                  </div>
                )}
              </div>
            </details>

            <button className="btn" disabled={validCount === 0 || saving} onClick={() => void save()}>
              {saving
                ? 'Wird gespeichert …'
                : targetSet
                  ? `➕ ${validCount} Vokabeln hinzufügen`
                  : `✓ Lernset erstellen (${validCount})`}
            </button>
          </>
        )}
      </div>
    </>
  );
}

/** Unsichere Einträge nach oben – die brauchen die Aufmerksamkeit zuerst. */
function sortForReview(entries: DraftEntry[]): DraftEntry[] {
  return [...entries].sort((a, b) => Number(b.needsReview) - Number(a.needsReview));
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function methodLabel(method: string): string {
  switch (method) {
    case 'columns':
      return 'zwei Spalten';
    case 'separator':
      return 'Trennzeichen';
    case 'alternating':
      return 'abwechselnde Zeilen';
    case 'ai':
      return 'KI-Strukturierung';
    default:
      return method;
  }
}

function suggestName(src: LangCode, dst: LangCode): string {
  const date = new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  if (src === 'unknown' || dst === 'unknown') return `Vokabeln ${date}`;
  return `${langLabel(src)} → ${langLabel(dst)} ${date}`;
}
