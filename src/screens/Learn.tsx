/**
 * Lernrunde mit vier Modi:
 *   write    – Übersetzung eintippen
 *   reverse  – rückwärts: Begriff zur Übersetzung eintippen
 *   choice   – Multiple Choice mit vier Antworten
 *   flash    – Karteikarte umdrehen und selbst bewerten
 *
 * Die Auswahl und Reihenfolge der Karten kommt aus dem Spaced-Repetition-System:
 * Falsches kommt in derselben Runde erneut, Sicheres verschwindet für Tage.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Card, Grade } from '../types';
import { applyGrade, buildQueue, requeue } from '../srs/scheduler';
import { cardsOfSet, recordSession, saveCard, useStore } from '../lib/store';
import { answerVariants, levenshtein, normalizeAnswer, shuffle } from '../lib/util';
import { EmptyState, TopBar } from '../components/ui';
import type { LearnMode, Screen } from '../App';

type Verdict = 'correct' | 'close' | 'wrong';

export function Learn({
  setId,
  mode,
  go,
}: {
  setId: string;
  mode: LearnMode;
  go: (screen: Screen) => void;
}) {
  const { sets, settings } = useStore();
  const set = sets.find((s) => s.id === setId);
  const allCards = cardsOfSet(setId);

  const [queue, setQueue] = useState<Card[]>(() =>
    buildQueue(allCards, { sessionSize: settings.sessionSize, newPerSession: settings.newPerSession }),
  );
  const [plannedCount] = useState(() => queue.length);
  const [input, setInput] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [stats, setStats] = useState({ answers: 0, correct: 0 });
  const [finished, setFinished] = useState(false);

  const startedAt = useRef(Date.now());
  const inputRef = useRef<HTMLInputElement>(null);
  const recorded = useRef(false);
  /** Zuletzt bewertete Karte – wird beim „Weiter" in die Warteschlange einsortiert. */
  const pendingRef = useRef<{ card: Card; grade: Grade } | null>(null);
  /** Welche Karten wurden in dieser Runde schon gezeigt? Steuert die Wiedervorlage. */
  const shownRef = useRef<Set<string>>(new Set());

  // Obergrenze, damit eine Runde auch bei vielen Fehlern endet, statt endlos zu laufen.
  const maxAnswers = Math.max(10, plannedCount * 3);

  const card = queue[0];
  const askTerm = mode !== 'reverse'; // true: Begriff zeigen, Übersetzung abfragen
  const prompt = card ? (askTerm ? card.term : card.translation) : '';
  const solution = card ? (askTerm ? card.translation : card.term) : '';

  // Antwortmöglichkeiten für Multiple Choice – bei jeder neuen Karte neu mischen.
  const choices = useMemo(() => {
    if (mode !== 'choice' || !card) return [];
    const pool = allCards
      .filter((c) => c.id !== card.id)
      .map((c) => (askTerm ? c.translation : c.term))
      .filter((t) => t && t !== solution);
    const distractors = shuffle(Array.from(new Set(pool))).slice(0, 3);
    return shuffle([solution, ...distractors]);
    // allCards ändert sich bei jeder Antwort (Store-Update), deshalb nur an card.id koppeln.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id, mode, solution]);

  // Nach jeder neuen Frage den Fokus wieder ins Eingabefeld setzen.
  useEffect(() => {
    if ((mode === 'write' || mode === 'reverse') && verdict === null) {
      inputRef.current?.focus();
    }
  }, [card?.id, mode, verdict]);

  // Runde beenden, sobald die Warteschlange leer ist.
  useEffect(() => {
    if (queue.length === 0 && !recorded.current && stats.answers > 0) {
      recorded.current = true;
      setFinished(true);
      void recordSession({
        setId,
        durationMs: Date.now() - startedAt.current,
        answers: stats.answers,
        correct: stats.correct,
      });
    }
  }, [queue.length, setId, stats.answers, stats.correct]);

  if (!set || allCards.length === 0) {
    return (
      <>
        <TopBar title="Lernen" onBack={() => go({ name: 'setDetail', setId })} />
        <div className="screen">
          <EmptyState icon="📭" title="Nichts zu lernen" text="Dieses Set enthält keine Vokabeln." />
        </div>
      </>
    );
  }

  if (finished || (queue.length === 0 && stats.answers > 0)) {
    const accuracy = stats.answers > 0 ? Math.round((stats.correct / stats.answers) * 100) : 0;
    return (
      <>
        <TopBar title="Runde beendet" onBack={() => go({ name: 'setDetail', setId })} />
        <div className="screen">
          <div className="center-empty">
            <div className="big" aria-hidden>
              {accuracy >= 80 ? '🎉' : accuracy >= 50 ? '👍' : '💪'}
            </div>
            <h2>{accuracy >= 80 ? 'Stark!' : 'Weiter so!'}</h2>
            <p className="muted">
              {stats.correct} von {stats.answers} Antworten richtig ({accuracy} %)
            </p>
          </div>
          <button className="btn" onClick={() => go({ name: 'learn', setId, mode })}>
            🔁 Noch eine Runde
          </button>
          <button className="btn secondary" onClick={() => go({ name: 'setDetail', setId })}>
            Zurück zum Lernset
          </button>
        </div>
      </>
    );
  }

  if (!card) {
    return (
      <>
        <TopBar title="Lernen" onBack={() => go({ name: 'setDetail', setId })} />
        <div className="screen">
          <EmptyState
            icon="✅"
            title="Alles wiederholt"
            text="Für dieses Set steht gerade nichts an. Komm später wieder – oder setze den Fortschritt zurück."
          />
          <button className="btn secondary" onClick={() => go({ name: 'setDetail', setId })}>
            Zurück
          </button>
        </div>
      </>
    );
  }

  /** Antwort bewerten und in die Statistik übernehmen (noch ohne Weiterschalten). */
  function grade(g: Grade, v: Verdict) {
    if (!card) return;
    const updated = applyGrade(card, g);
    void saveCard(updated);
    shownRef.current.add(card.id);
    setStats((s) => ({ answers: s.answers + 1, correct: s.correct + (g >= 2 ? 1 : 0) }));
    setVerdict(v);
    // Karte im Zustand nach der Bewertung merken, damit requeue sie korrekt einsortiert.
    pendingRef.current = { card: updated, grade: g };
  }

  function next() {
    const pending = pendingRef.current;
    pendingRef.current = null;

    if (stats.answers >= maxAnswers) {
      setQueue([]);
      setFinished(true);
      return;
    }

    setQueue((q) =>
      pending ? requeue(q, 0, pending.card, pending.grade, shownRef.current) : q.slice(1),
    );
    setInput('');
    setVerdict(null);
    setPicked(null);
    setRevealed(false);
  }

  function checkTyped() {
    if (!card || verdict !== null) return;
    const given = normalizeAnswer(input, settings.lenientAnswers);
    if (!given) return;
    const accepted = answerVariants(solution).map((v) => normalizeAnswer(v, settings.lenientAnswers));

    if (accepted.some((a) => a === given)) {
      grade(2, 'correct');
      return;
    }
    // Tippfehler-Toleranz: ein Zeichen Abweichung bei längeren Wörtern.
    const close = accepted.some((a) => a.length >= 5 && levenshtein(a, given) <= 1);
    if (close && settings.lenientAnswers) {
      grade(1, 'close');
      return;
    }
    grade(0, 'wrong');
  }

  const done = Math.max(0, plannedCount - queue.length);
  const progressPct = plannedCount > 0 ? Math.min(100, (done / plannedCount) * 100) : 0;

  return (
    <>
      <TopBar
        title={MODE_TITLE[mode]}
        onBack={() => go({ name: 'setDetail', setId })}
        action={<span className="badge">{queue.length} übrig</span>}
      />
      <div className="screen">
        <div className="progress-track">
          <span className="bar-learning" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="learn-card">
          <p className="muted">{askTerm ? 'Was heißt …' : 'Wie heißt das Original von …'}</p>
          <p className="prompt">{prompt}</p>
          {card.note && <span className="badge">{card.note}</span>}
          {mode === 'flash' && revealed && <p className="answer">{solution}</p>}
        </div>

        {/* ---------------- Modus: Schreiben / Übersetzung ---------------- */}
        {(mode === 'write' || mode === 'reverse') && (
          <>
            <input
              ref={inputRef}
              className="input"
              value={input}
              placeholder="Deine Antwort"
              disabled={verdict !== null}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (verdict === null) checkTyped();
                else next();
              }}
            />
            {verdict === null ? (
              <div className="btn-row">
                <button className="btn secondary" onClick={() => grade(0, 'wrong')}>
                  Weiß ich nicht
                </button>
                <button className="btn" onClick={checkTyped} disabled={!input.trim()}>
                  Prüfen
                </button>
              </div>
            ) : (
              <>
                <Feedback verdict={verdict} solution={solution} given={input} />
                <button className="btn" onClick={next}>
                  Weiter →
                </button>
              </>
            )}
          </>
        )}

        {/* ---------------- Modus: Multiple Choice ---------------- */}
        {mode === 'choice' && (
          <>
            <div className="list">
              {choices.map((choice) => {
                let cls = '';
                if (verdict !== null) {
                  if (choice === solution) cls = 'correct';
                  else if (choice === picked) cls = 'wrong';
                }
                return (
                  <button
                    key={choice}
                    className={`choice ${cls}`}
                    disabled={verdict !== null}
                    onClick={() => {
                      setPicked(choice);
                      grade(choice === solution ? 2 : 0, choice === solution ? 'correct' : 'wrong');
                    }}
                  >
                    {choice}
                  </button>
                );
              })}
            </div>
            {verdict !== null && (
              <button className="btn" onClick={next}>
                Weiter →
              </button>
            )}
          </>
        )}

        {/* ---------------- Modus: Karteikarten ---------------- */}
        {mode === 'flash' && (
          <>
            {!revealed ? (
              <button className="btn" onClick={() => setRevealed(true)}>
                👁 Lösung zeigen
              </button>
            ) : verdict === null ? (
              <div className="grade-row">
                <button className="btn danger" onClick={() => grade(0, 'wrong')}>
                  <span>❌</span>
                  <span>Noch nicht</span>
                </button>
                <button className="btn secondary" onClick={() => grade(1, 'close')}>
                  <span>🤔</span>
                  <span>Unsicher</span>
                </button>
                <button className="btn" onClick={() => grade(2, 'correct')}>
                  <span>✅</span>
                  <span>Gewusst</span>
                </button>
              </div>
            ) : (
              <button className="btn" onClick={next}>
                Weiter →
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}

function Feedback({ verdict, solution, given }: { verdict: Verdict; solution: string; given: string }) {
  if (verdict === 'correct') {
    return (
      <div className="feedback ok">
        <span aria-hidden>✅</span>
        <span>Richtig!</span>
      </div>
    );
  }
  if (verdict === 'close') {
    return (
      <div className="feedback ok" style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}>
        <span aria-hidden>🤏</span>
        <span>
          Fast! Richtig ist: <strong>{solution}</strong>
        </span>
      </div>
    );
  }
  return (
    <div className="feedback bad">
      <span aria-hidden>❌</span>
      <span>
        {given.trim() ? 'Leider falsch. ' : ''}Richtig ist: <strong>{solution}</strong>
      </span>
    </div>
  );
}

const MODE_TITLE: Record<LearnMode, string> = {
  write: 'Schreiben',
  choice: 'Multiple Choice',
  flash: 'Karteikarten',
  reverse: 'Übersetzung',
};
