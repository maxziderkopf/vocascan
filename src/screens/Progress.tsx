/** Gesamtfortschritt: Zahlen, Streak, Lernzeit, schwierige Vokabeln. */
import { useStore } from '../lib/store';
import { cardStatus, summarize } from '../srs/scheduler';
import { formatDuration, todayKey } from '../lib/util';
import { EmptyState, ProgressBar, Stat, TopBar } from '../components/ui';
import type { Screen } from '../App';

export function Progress({ go }: { go: (screen: Screen) => void }) {
  const { cards, sets, stats } = useStore();
  const overall = summarize(cards);

  const hardest = cards
    .filter((c) => cardStatus(c) === 'difficult' || c.wrong >= 2)
    .sort((a, b) => b.wrong - a.wrong || b.lapses - a.lapses)
    .slice(0, 8);

  // Letzte 7 Tage als kleines Balkendiagramm.
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    const key = todayKey(d);
    return { key, label: d.toLocaleDateString('de-DE', { weekday: 'short' })[0], ms: stats.daily[key] ?? 0 };
  });
  const maxMs = Math.max(1, ...days.map((d) => d.ms));

  if (cards.length === 0) {
    return (
      <>
        <TopBar title="Fortschritt" onBack={() => go({ name: 'home' })} />
        <div className="screen">
          <EmptyState
            icon="📊"
            title="Noch keine Daten"
            text="Sobald du das erste Lernset lernst, siehst du hier deinen Fortschritt."
            action={
              <button className="btn" onClick={() => go({ name: 'scan' })}>
                📷 Vokabeln scannen
              </button>
            }
          />
        </div>
      </>
    );
  }

  return (
    <>
      <TopBar title="Fortschritt" onBack={() => go({ name: 'home' })} />
      <div className="screen">
        <section className="card">
          <div className="section-title" style={{ marginBottom: 10 }}>
            <h2>Gesamt</h2>
            <span className="muted">
              {cards.length} Vokabeln in {sets.length} {sets.length === 1 ? 'Set' : 'Sets'}
            </span>
          </div>
          <ProgressBar progress={overall} />
          <p className="muted" style={{ marginTop: 10 }}>
            ✓ {overall.known} gelernt · ⚠ {overall.learning + overall.shaky} unsicher · ✗{' '}
            {overall.difficult} schwierig
          </p>
        </section>

        <div className="stat-grid">
          <Stat value={`🔥 ${stats.streak}`} name="Tage in Folge" />
          <Stat value={`🏆 ${stats.bestStreak}`} name="längste Serie" />
          <Stat
            value={`${stats.totalAnswers > 0 ? Math.round((stats.totalCorrect / stats.totalAnswers) * 100) : 0} %`}
            name="Trefferquote"
          />
          <Stat value={formatDuration(stats.totalStudyMs)} name="Lernzeit gesamt" />
        </div>

        <section className="card">
          <h2 style={{ marginBottom: 12 }}>Letzte 7 Tage</h2>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 90 }}>
            {days.map((day) => (
              <div key={day.key} style={{ flex: 1, textAlign: 'center' }}>
                <div
                  title={formatDuration(day.ms)}
                  style={{
                    height: `${Math.max(4, (day.ms / maxMs) * 70)}px`,
                    background: day.ms > 0 ? 'var(--primary)' : 'var(--surface-2)',
                    borderRadius: 6,
                    marginBottom: 6,
                    transition: 'height 0.3s',
                  }}
                />
                <span className="muted" style={{ fontSize: '0.75rem' }}>
                  {day.label}
                </span>
              </div>
            ))}
          </div>
        </section>

        {sets.length > 0 && (
          <section className="card">
            <h2 style={{ marginBottom: 12 }}>Pro Lernset</h2>
            <div className="list">
              {sets.map((set) => {
                const p = summarize(cards.filter((c) => c.setId === set.id));
                return (
                  <div key={set.id}>
                    <div className="row" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                      <span style={{ fontWeight: 600 }}>{set.name}</span>
                      <span className="muted">
                        {p.known}/{p.total}
                      </span>
                    </div>
                    <ProgressBar progress={p} />
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {hardest.length > 0 && (
          <section className="card">
            <h2 style={{ marginBottom: 4 }}>Schwierige Vokabeln</h2>
            <p className="muted" style={{ marginBottom: 12 }}>
              Diese kommen im Lernmodus besonders häufig dran.
            </p>
            <div className="list">
              {hardest.map((card) => (
                <div
                  key={card.id}
                  style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}
                >
                  <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    <strong>{card.term}</strong>
                    <span className="muted"> → {card.translation}</span>
                  </span>
                  <span className="badge bad">{card.wrong}× falsch</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
