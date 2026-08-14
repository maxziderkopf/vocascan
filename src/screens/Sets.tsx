/** Übersicht aller Lernsets. */
import { useStore } from '../lib/store';
import { summarize } from '../srs/scheduler';
import { langFlag } from '../ocr/languages';
import { EmptyState, ProgressBar, TopBar } from '../components/ui';
import type { Screen } from '../App';

export function Sets({ go }: { go: (screen: Screen) => void }) {
  const { sets, cards } = useStore();

  return (
    <>
      <TopBar
        title="Meine Lernsets"
        onBack={() => go({ name: 'home' })}
        action={
          <button className="icon-btn" aria-label="Neues Set scannen" onClick={() => go({ name: 'scan' })}>
            ＋
          </button>
        }
      />
      <div className="screen">
        {sets.length === 0 ? (
          <EmptyState
            icon="📚"
            title="Noch keine Lernsets"
            text="Fotografiere deine erste Vokabelliste – daraus wird automatisch ein Lernset."
            action={
              <button className="btn" onClick={() => go({ name: 'scan' })}>
                📷 Vokabeln scannen
              </button>
            }
          />
        ) : (
          <div className="list">
            {sets.map((set) => {
              const setCards = cards.filter((c) => c.setId === set.id);
              const progress = summarize(setCards);
              return (
                <button
                  key={set.id}
                  className="set-card"
                  onClick={() => go({ name: 'setDetail', setId: set.id })}
                >
                  <div className="row" style={{ marginBottom: 6 }}>
                    <span className="name">📚 {set.name}</span>
                    <span className="badge info">
                      {langFlag(set.srcLang)} → {langFlag(set.dstLang)}
                    </span>
                  </div>
                  <p className="muted" style={{ marginBottom: 10 }}>
                    {progress.total} Vokabeln
                    {progress.dueCount > 0 && ` · ${progress.dueCount} fällig`}
                  </p>
                  <ProgressBar progress={progress} />
                  <div className="row" style={{ marginTop: 8 }}>
                    <span className="muted">
                      ✓ {progress.known} · ⚠ {progress.learning + progress.shaky} · ✗{' '}
                      {progress.difficult}
                    </span>
                    <span className="muted">{Math.round(progress.mastery * 100)} %</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
