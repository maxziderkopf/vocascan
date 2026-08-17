/** Detailansicht eines Lernsets: Lernmodus wählen, Vokabeln bearbeiten, Set verwalten. */
import { useState } from 'react';
import type { Card } from '../types';
import {
  addManualCard,
  cardsOfSet,
  createFolder,
  moveSetToFolder,
  removeCard,
  removeSet,
  renameSet,
  resetSetProgress,
  saveCard,
  useStore,
} from '../lib/store';
import { STATUS_LABEL, cardStatus, summarize } from '../srs/scheduler';
import { langFlag, langLabel } from '../ocr/languages';
import { formatDuration } from '../lib/util';
import { EmptyState, Notice, ProgressBar, Stat, TopBar } from '../components/ui';
import type { LearnMode, Screen } from '../App';

const MODES: { id: LearnMode; icon: string; title: string; text: string }[] = [
  { id: 'write', icon: '⌨️', title: 'Schreiben', text: 'Übersetzung eintippen' },
  { id: 'choice', icon: '🔤', title: 'Multiple Choice', text: 'Aus vier Antworten wählen' },
  { id: 'flash', icon: '🃏', title: 'Karteikarten', text: 'Antippen und selbst bewerten' },
  { id: 'reverse', icon: '🔄', title: 'Übersetzung', text: 'Rückwärts abfragen' },
];

export function SetDetail({
  setId,
  flash,
  go,
}: {
  setId: string;
  flash?: string;
  go: (screen: Screen) => void;
}) {
  const { sets, folders } = useStore();
  const set = sets.find((s) => s.id === setId);
  const cards = cardsOfSet(setId);
  const progress = summarize(cards);
  const folder = folders.find((f) => f.id === set?.folderId);

  const [tab, setTab] = useState<'learn' | 'cards'>('learn');
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(set?.name ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [newTerm, setNewTerm] = useState('');
  const [newTranslation, setNewTranslation] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  if (!set) {
    return (
      <>
        <TopBar title="Lernset" onBack={() => go({ name: 'sets' })} />
        <div className="screen">
          <EmptyState icon="🤷" title="Set nicht gefunden" text="Es wurde vermutlich gelöscht." />
        </div>
      </>
    );
  }

  return (
    <>
      <TopBar title={set.name} onBack={() => go({ name: 'sets' })} />
      <div className="screen">
        {flash && <Notice kind="info">{flash}</Notice>}

        <section className="card">
          <div className="row section-title" style={{ marginBottom: 10 }}>
            <span className="badge info">
              {langFlag(set.srcLang)} {langLabel(set.srcLang)} → {langFlag(set.dstLang)}{' '}
              {langLabel(set.dstLang)}
            </span>
            <span className="muted">{progress.total} Vokabeln</span>
          </div>
          {folder && (
            <p className="muted" style={{ marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="folder-dot" style={{ background: folder.color }} />
              {folder.name}
            </p>
          )}
          <ProgressBar progress={progress} />
          <div className="stat-grid" style={{ marginTop: 14 }}>
            <Stat value={<span style={{ color: 'var(--success)' }}>✓ {progress.known}</span>} name="gelernt" />
            <Stat
              value={<span style={{ color: 'var(--warn)' }}>⚠ {progress.learning + progress.shaky}</span>}
              name="unsicher"
            />
            <Stat value={<span style={{ color: 'var(--danger)' }}>✗ {progress.difficult}</span>} name="schwierig" />
            <Stat value={`${Math.round(progress.accuracy * 100)} %`} name="Trefferquote" />
          </div>
          {(set.studyMs > 0 || progress.dueCount > 0) && (
            <p className="muted" style={{ marginTop: 12 }}>
              {progress.dueCount > 0 && `${progress.dueCount} fällig · `}
              {set.sessions} Runden · {formatDuration(set.studyMs)} Lernzeit
            </p>
          )}
        </section>

        <div className="chip-row">
          <button className={`chip ${tab === 'learn' ? 'active' : ''}`} onClick={() => setTab('learn')}>
            Lernen
          </button>
          <button className={`chip ${tab === 'cards' ? 'active' : ''}`} onClick={() => setTab('cards')}>
            Vokabeln ({cards.length})
          </button>
        </div>

        {tab === 'learn' ? (
          <>
            {cards.length === 0 ? (
              <EmptyState
                icon="📝"
                title="Noch keine Vokabeln"
                text="Füge Vokabeln per Foto oder manuell hinzu."
                action={
                  <button className="btn" onClick={() => go({ name: 'scan', addToSetId: set.id })}>
                    📷 Foto hinzufügen
                  </button>
                }
              />
            ) : (
              <div className="list">
                {MODES.map((mode) => (
                  <button
                    key={mode.id}
                    className="set-card"
                    onClick={() => go({ name: 'learn', setId: set.id, mode: mode.id })}
                  >
                    <div className="row">
                      <div>
                        <div className="name">
                          {mode.icon} {mode.title}
                        </div>
                        <p className="muted">{mode.text}</p>
                      </div>
                      <span aria-hidden style={{ fontSize: '1.3rem', color: 'var(--text-dim)' }}>
                        ›
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}

            <button className="btn secondary" onClick={() => go({ name: 'scan', addToSetId: set.id })}>
              📷 Weiteres Foto hinzufügen
            </button>

            <details className="details">
              <summary>Set verwalten</summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
                {renaming ? (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      aria-label="Neuer Name"
                    />
                    <button
                      className="btn small"
                      onClick={() => {
                        void renameSet(set.id, nameDraft);
                        setRenaming(false);
                      }}
                    >
                      OK
                    </button>
                  </div>
                ) : (
                  <button
                    className="btn secondary small"
                    onClick={() => {
                      setNameDraft(set.name);
                      setRenaming(true);
                    }}
                  >
                    ✏️ Umbenennen
                  </button>
                )}

                <div className="field">
                  <label className="label" htmlFor="move-folder">
                    Ordner
                  </label>
                  {creatingFolder ? (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        className="input"
                        autoFocus
                        value={newFolderName}
                        placeholder="z. B. Französisch Vokabeltest"
                        onChange={(e) => setNewFolderName(e.target.value)}
                        onKeyDown={async (e) => {
                          if (e.key === 'Enter' && newFolderName.trim()) {
                            const created = await createFolder(newFolderName);
                            await moveSetToFolder(set.id, created.id);
                            setNewFolderName('');
                            setCreatingFolder(false);
                          }
                          if (e.key === 'Escape') setCreatingFolder(false);
                        }}
                      />
                      <button
                        className="btn small"
                        disabled={!newFolderName.trim()}
                        onClick={async () => {
                          const created = await createFolder(newFolderName);
                          await moveSetToFolder(set.id, created.id);
                          setNewFolderName('');
                          setCreatingFolder(false);
                        }}
                      >
                        OK
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <select
                        id="move-folder"
                        className="select"
                        value={set.folderId ?? ''}
                        onChange={(e) => void moveSetToFolder(set.id, e.target.value || null)}
                      >
                        <option value="">Kein Ordner</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <button className="btn secondary small" onClick={() => setCreatingFolder(true)}>
                        + Neu
                      </button>
                    </div>
                  )}
                </div>

                <button
                  className="btn secondary small"
                  onClick={() => {
                    if (confirm('Lernfortschritt dieses Sets zurücksetzen?')) {
                      void resetSetProgress(set.id);
                    }
                  }}
                >
                  🔄 Fortschritt zurücksetzen
                </button>

                {confirmDelete ? (
                  <div className="btn-row">
                    <button
                      className="btn danger small"
                      onClick={() => {
                        void removeSet(set.id).then(() => go({ name: 'sets' }));
                      }}
                    >
                      Wirklich löschen
                    </button>
                    <button className="btn secondary small" onClick={() => setConfirmDelete(false)}>
                      Abbrechen
                    </button>
                  </div>
                ) : (
                  <button className="btn danger small" onClick={() => setConfirmDelete(true)}>
                    🗑 Lernset löschen
                  </button>
                )}
              </div>
            </details>
          </>
        ) : (
          <>
            <section className="card tight">
              <p className="label">Vokabel hinzufügen</p>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input"
                  placeholder={langLabel(set.srcLang)}
                  value={newTerm}
                  onChange={(e) => setNewTerm(e.target.value)}
                />
                <input
                  className="input"
                  placeholder={langLabel(set.dstLang)}
                  value={newTranslation}
                  onChange={(e) => setNewTranslation(e.target.value)}
                />
              </div>
              <button
                className="btn small"
                style={{ marginTop: 10, width: '100%' }}
                disabled={!newTerm.trim() || !newTranslation.trim()}
                onClick={() => {
                  void addManualCard(set.id, newTerm, newTranslation);
                  setNewTerm('');
                  setNewTranslation('');
                }}
              >
                + Hinzufügen
              </button>
            </section>

            <div className="list">
              {cards.map((card) => (
                <CardRow key={card.id} card={card} />
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}

function CardRow({ card }: { card: Card }) {
  const [term, setTerm] = useState(card.term);
  const [translation, setTranslation] = useState(card.translation);
  const status = cardStatus(card);
  const badgeClass =
    status === 'known' ? 'ok' : status === 'difficult' ? 'bad' : status === 'new' ? '' : 'warn';

  function commit() {
    if (term.trim() === card.term && translation.trim() === card.translation) return;
    if (!term.trim() || !translation.trim()) {
      setTerm(card.term);
      setTranslation(card.translation);
      return;
    }
    void saveCard({ ...card, term: term.trim(), translation: translation.trim() });
  }

  return (
    <div className="entry">
      <div className="entry-fields">
        <input value={term} onChange={(e) => setTerm(e.target.value)} onBlur={commit} aria-label="Begriff" />
        <input
          value={translation}
          onChange={(e) => setTranslation(e.target.value)}
          onBlur={commit}
          aria-label="Übersetzung"
        />
      </div>
      <button className="icon-btn" aria-label="Vokabel löschen" onClick={() => void removeCard(card.id)}>
        🗑
      </button>
      <div className="entry-meta">
        <span className={`badge ${badgeClass}`}>{STATUS_LABEL[status]}</span>
        {card.correct + card.wrong > 0 && (
          <span className="muted">
            {card.correct} richtig · {card.wrong} falsch
          </span>
        )}
      </div>
    </div>
  );
}
