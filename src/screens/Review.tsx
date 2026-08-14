/**
 * Prüfansicht nach dem Scan.
 *
 * Grundsatz: Es wird nichts blind übernommen. Unsichere Einträge sind farblich
 * hervorgehoben und stehen oben, jede Zelle ist direkt editierbar, jeder Eintrag
 * löschbar. Erst „Lernset erstellen" schreibt Daten in die Datenbank.
 */
import { useMemo, useState } from 'react';
import type { DraftEntry, LangCode } from '../types';
import { LANGUAGES, langFlag, langLabel } from '../ocr/languages';
import { addEntriesToSet, createSetFromEntries, useStore } from '../lib/store';
import { Notice, TopBar } from '../components/ui';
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
  const { sets } = useStore();
  const targetSet = outcome.addToSetId ? sets.find((s) => s.id === outcome.addToSetId) : undefined;

  const [entries, setEntries] = useState<DraftEntry[]>(() =>
    // Unsichere Einträge zuerst – die brauchen die Aufmerksamkeit.
    [...outcome.result.entries].sort((a, b) => Number(b.needsReview) - Number(a.needsReview)),
  );
  const [srcLang, setSrcLang] = useState<LangCode>(targetSet?.srcLang ?? outcome.result.srcLang);
  const [dstLang, setDstLang] = useState<LangCode>(targetSet?.dstLang ?? outcome.result.dstLang);
  const [name, setName] = useState(() => suggestName(outcome.result.srcLang, outcome.result.dstLang));
  const [showPreview, setShowPreview] = useState(false);
  const [saving, setSaving] = useState(false);

  const reviewCount = useMemo(() => entries.filter((e) => e.needsReview).length, [entries]);
  const validCount = useMemo(
    () => entries.filter((e) => e.term.trim() && e.translation.trim()).length,
    [entries],
  );

  function patch(id: string, field: 'term' | 'translation', value: string) {
    setEntries((list) =>
      list.map((e) =>
        e.id === id
          ? { ...e, [field]: value, needsReview: false, reviewReason: undefined }
          : e,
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

  async function save() {
    const clean = entries
      .map((e) => ({ ...e, term: e.term.trim(), translation: e.translation.trim() }))
      .filter((e) => e.term && e.translation);
    if (clean.length === 0) return;

    setSaving(true);
    try {
      if (targetSet) {
        const added = await addEntriesToSet(targetSet.id, clean);
        go({ name: 'setDetail', setId: targetSet.id, flash: `${added} Vokabeln hinzugefügt` });
      } else {
        const set = await createSetFromEntries({ name, srcLang, dstLang, entries: clean });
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
        {outcome.result.warnings.map((w) => (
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
              </p>
            </section>

            {reviewCount > 0 && (
              <button className="btn secondary" onClick={acceptAll}>
                ✓ Alle übernehmen
              </button>
            )}

            <div className="list">
              {entries.map((entry) => (
                <div key={entry.id} className={`entry ${entry.needsReview ? 'review' : ''}`}>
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
                  {(entry.needsReview || entry.note) && (
                    <div className="entry-meta">
                      {entry.needsReview && (
                        <span className="badge warn">⚠ {entry.reviewReason ?? 'Bitte prüfen'}</span>
                      )}
                      {entry.note && <span className="badge">{entry.note}</span>}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <button className="btn ghost" onClick={addEmpty}>
              + Vokabel hinzufügen
            </button>

            <details className="details">
              <summary>Foto und nicht verwendete Zeilen anzeigen</summary>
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
