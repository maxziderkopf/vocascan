/** Startseite: der wichtigste Weg (Scannen) steht ganz oben und ist nicht zu übersehen. */
import { useStore } from '../lib/store';
import { summarize } from '../srs/scheduler';
import { formatDuration } from '../lib/util';
import { langFlag } from '../ocr/languages';
import { ProgressBar } from '../components/ui';
import type { Screen } from '../App';

export function Home({ go }: { go: (screen: Screen) => void }) {
  const { sets, cards, stats } = useStore();
  const overall = summarize(cards);
  const recent = sets.slice(0, 3);

  return (
    <div className="screen">
      <div>
        <p className="muted">Willkommen zurück</p>
        <h1>Vokabeln</h1>
      </div>

      <section className="card hero">
        <h2>Liste fotografieren statt abtippen</h2>
        <p>Foto machen, kurz prüfen, sofort lernen. Kein manuelles Übertragen mehr.</p>
        <button className="btn" onClick={() => go({ name: 'scan' })}>
          📷 Vokabeln scannen
        </button>
      </section>

      {cards.length > 0 && (
        <section className="card">
          <div className="section-title" style={{ marginBottom: 10 }}>
            <h2>Dein Stand</h2>
            <span className="muted">{cards.length} Vokabeln</span>
          </div>
          <ProgressBar progress={overall} />
          <div className="stat-grid" style={{ marginTop: 14 }}>
            <div className="stat">
              <div className="value" style={{ color: 'var(--success)' }}>
                ✓ {overall.known}
              </div>
              <div className="name">gelernt</div>
            </div>
            <div className="stat">
              <div className="value" style={{ color: 'var(--warn)' }}>
                ⚠ {overall.learning + overall.shaky}
              </div>
              <div className="name">unsicher</div>
            </div>
            <div className="stat">
              <div className="value" style={{ color: 'var(--danger)' }}>
                ✗ {overall.difficult}
              </div>
              <div className="name">schwierig</div>
            </div>
            <div className="stat">
              <div className="value">🔥 {stats.streak}</div>
              <div className="name">Tage in Folge</div>
            </div>
          </div>
          {overall.dueCount > 0 && (
            <p className="muted" style={{ marginTop: 12 }}>
              {overall.dueCount} Vokabeln sind zur Wiederholung fällig.
            </p>
          )}
        </section>
      )}

      <button className="btn secondary" onClick={() => go({ name: 'sets' })}>
        📚 Meine Lernsets{sets.length > 0 ? ` (${sets.length})` : ''}
      </button>
      <button className="btn secondary" onClick={() => go({ name: 'progress' })}>
        📊 Fortschritt
      </button>

      {recent.length > 0 && (
        <>
          <div className="section-title">
            <h2>Zuletzt benutzt</h2>
            <button className="btn ghost small" onClick={() => go({ name: 'sets' })}>
              Alle
            </button>
          </div>
          <div className="list">
            {recent.map((set) => {
              const setCards = cards.filter((c) => c.setId === set.id);
              const progress = summarize(setCards);
              return (
                <button
                  key={set.id}
                  className="set-card"
                  onClick={() => go({ name: 'setDetail', setId: set.id })}
                >
                  <div className="row" style={{ marginBottom: 8 }}>
                    <span className="name">{set.name}</span>
                    <span className="badge info">
                      {langFlag(set.srcLang)} → {langFlag(set.dstLang)}
                    </span>
                  </div>
                  <ProgressBar progress={progress} />
                  <div className="row" style={{ marginTop: 8 }}>
                    <span className="muted">
                      {progress.known}/{progress.total} gelernt
                    </span>
                    {set.studyMs > 0 && <span className="muted">{formatDuration(set.studyMs)}</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
