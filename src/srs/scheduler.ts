/**
 * Spaced Repetition – eigene Umsetzung nach den bekannten Prinzipien
 * (Lernschritte in Minuten, danach wachsende Intervalle mit Leichtigkeitsfaktor).
 *
 * Grundgedanke:
 *   - Neue und falsch beantwortete Vokabeln kommen schon in derselben Runde wieder.
 *   - Sitzt eine Vokabel, wächst der Abstand: 1 Tag -> 3 Tage -> Tage * Leichtigkeit.
 *   - Der Leichtigkeitsfaktor steigt bei sicheren Antworten und fällt bei Fehlern,
 *     damit schwierige Vokabeln dauerhaft häufiger drankommen.
 */
import type { Card, CardStatus, Grade } from '../types';

const MIN_EASE = 1.3;
const MAX_EASE = 2.8;
const START_EASE = 2.5;

/** Lernschritte in Minuten, bevor eine Vokabel in den Tagesrhythmus wechselt. */
const LEARNING_STEPS = [1, 10];
const FIRST_REVIEW_MIN = 24 * 60; // 1 Tag
const SECOND_REVIEW_MIN = 3 * 24 * 60; // 3 Tage
const MAX_INTERVAL_MIN = 180 * 24 * 60; // Deckel bei ~6 Monaten

export function newCardDefaults(): Pick<
  Card,
  'ease' | 'intervalMin' | 'reps' | 'lapses' | 'dueAt' | 'correct' | 'wrong'
> {
  return {
    ease: START_EASE,
    intervalMin: 0,
    reps: 0,
    lapses: 0,
    dueAt: Date.now(),
    correct: 0,
    wrong: 0,
  };
}

/** Antwortqualität -> Anpassung des Leichtigkeitsfaktors. */
function adjustEase(ease: number, grade: Grade): number {
  const q = [1, 3, 4, 5][grade]; // 0=falsch .. 3=sofort gewusst
  const next = ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  return Math.min(MAX_EASE, Math.max(MIN_EASE, next));
}

/**
 * Berechnet den neuen Zustand einer Karte nach einer Antwort.
 * Gibt eine neue Karte zurück (keine Mutation), damit React sauber neu rendert.
 */
export function applyGrade(card: Card, grade: Grade, now = Date.now()): Card {
  const ease = adjustEase(card.ease, grade);
  let reps = card.reps;
  let lapses = card.lapses;
  let intervalMin: number;

  if (grade === 0) {
    // Falsch: zurück an den Anfang der Lernschritte.
    if (reps > 0) lapses += 1;
    reps = 0;
    intervalMin = LEARNING_STEPS[0];
  } else if (grade === 1) {
    // Unsicher: kein Fortschritt, aber auch kein kompletter Rückschritt.
    intervalMin = card.reps === 0 ? LEARNING_STEPS[0] : Math.max(LEARNING_STEPS[1], card.intervalMin * 0.5);
    reps = Math.max(0, reps);
  } else {
    reps += 1;
    if (reps === 1) intervalMin = LEARNING_STEPS[1];
    else if (reps === 2) intervalMin = FIRST_REVIEW_MIN;
    else if (reps === 3) intervalMin = SECOND_REVIEW_MIN;
    else intervalMin = card.intervalMin * ease;

    // "Sofort gewusst" überspringt einen Schritt.
    if (grade === 3) intervalMin *= 1.3;
  }

  intervalMin = Math.min(MAX_INTERVAL_MIN, Math.max(1, Math.round(intervalMin)));

  return {
    ...card,
    ease,
    reps,
    lapses,
    intervalMin,
    dueAt: now + intervalMin * 60_000,
    correct: card.correct + (grade >= 2 ? 1 : 0),
    wrong: card.wrong + (grade === 0 ? 1 : 0),
    lastSeenAt: now,
  };
}

/** Abgeleiteter Status für Fortschrittsanzeige und Filter. */
export function cardStatus(card: Card): CardStatus {
  const attempts = card.correct + card.wrong;
  const accuracy = attempts > 0 ? card.correct / attempts : 1;

  if (card.lapses >= 3 || (attempts >= 4 && accuracy < 0.5)) return 'difficult';
  if (attempts === 0 && card.reps === 0) return 'new';
  if (card.reps >= 3 && card.intervalMin >= FIRST_REVIEW_MIN) return 'known';
  if (card.reps >= 1) return 'learning';
  return 'shaky';
}

export const STATUS_LABEL: Record<CardStatus, string> = {
  new: 'Neu',
  learning: 'Am Lernen',
  shaky: 'Unsicher',
  known: 'Gelernt',
  difficult: 'Schwierig',
};

export interface SetProgress {
  total: number;
  known: number;
  learning: number;
  shaky: number;
  difficult: number;
  newCount: number;
  dueCount: number;
  accuracy: number;
  /** 0 – 1, gewichteter Lernfortschritt für die Fortschrittsleiste. */
  mastery: number;
}

export function summarize(cards: Card[], now = Date.now()): SetProgress {
  const result: SetProgress = {
    total: cards.length,
    known: 0,
    learning: 0,
    shaky: 0,
    difficult: 0,
    newCount: 0,
    dueCount: 0,
    accuracy: 0,
    mastery: 0,
  };

  let answers = 0;
  let correct = 0;
  let masterySum = 0;

  for (const card of cards) {
    const status = cardStatus(card);
    if (status === 'known') result.known++;
    else if (status === 'learning') result.learning++;
    else if (status === 'difficult') result.difficult++;
    else if (status === 'new') result.newCount++;
    else result.shaky++;

    // "Fällig" meint eine anstehende Wiederholung – noch nie gelernte
    // Vokabeln sind neu, nicht fällig.
    if (status !== 'new' && card.dueAt <= now) result.dueCount++;
    answers += card.correct + card.wrong;
    correct += card.correct;

    // Fortschritt pro Karte: 0 (neu) bis 1 (sicher im Tagesrhythmus)
    masterySum += Math.min(1, card.intervalMin / FIRST_REVIEW_MIN) * (status === 'difficult' ? 0.5 : 1);
  }

  result.accuracy = answers > 0 ? correct / answers : 0;
  result.mastery = cards.length > 0 ? masterySum / cards.length : 0;
  return result;
}

/**
 * Stellt die Warteschlange einer Lernrunde zusammen.
 * Reihenfolge: fällige Wiederholungen zuerst, dann eine begrenzte Zahl neuer
 * Vokabeln, aufgefüllt mit den am wenigsten sicheren Karten.
 */
export function buildQueue(
  cards: Card[],
  options: { sessionSize: number; newPerSession: number; now?: number },
): Card[] {
  const now = options.now ?? Date.now();

  const due = cards
    .filter((c) => c.reps > 0 || c.correct + c.wrong > 0)
    .filter((c) => c.dueAt <= now)
    .sort((a, b) => a.dueAt - b.dueAt);

  const fresh = cards
    .filter((c) => c.reps === 0 && c.correct + c.wrong === 0)
    .slice(0, Math.max(0, options.newPerSession));

  const queue = [...due, ...fresh];

  if (queue.length < options.sessionSize) {
    const chosen = new Set(queue.map((c) => c.id));
    const rest = cards
      .filter((c) => !chosen.has(c.id))
      .sort((a, b) => {
        // Am wenigsten gefestigt zuerst.
        const scoreA = a.intervalMin - a.lapses * 600;
        const scoreB = b.intervalMin - b.lapses * 600;
        return scoreA - scoreB;
      });
    queue.push(...rest.slice(0, options.sessionSize - queue.length));
  }

  return queue.slice(0, options.sessionSize);
}

/**
 * Karte innerhalb der laufenden Runde neu einsortieren.
 * Falsch beantwortete Vokabeln kommen nach wenigen weiteren Karten erneut –
 * genau das macht den Lerneffekt in einer einzelnen Sitzung aus.
 *
 * Wichtig: Vor der Wiedervorlage muss mindestens eine in dieser Runde noch
 * nicht gezeigte Karte liegen. Ohne diese Regel würden bei lauter falschen
 * Antworten immer dieselben paar Karten im Kreis laufen und der Rest des
 * Lernsets käme nie an die Reihe.
 */
export function requeue(
  queue: Card[],
  index: number,
  card: Card,
  grade: Grade,
  shownIds: ReadonlySet<string> = new Set(),
): Card[] {
  const next = queue.slice();
  next.splice(index, 1);
  if (grade >= 2) return next; // gewusst -> raus aus dieser Runde
  if (next.length === 0) return [card];

  const gap = grade === 0 ? 3 : 6;
  let insertAt = Math.min(next.length, index + gap);

  // Position hinter der n-ten noch ungesehenen Karte suchen (n = gap, begrenzt
  // durch die tatsächlich vorhandenen neuen Karten).
  const unseenTotal = next.reduce((sum, c) => sum + (shownIds.has(c.id) ? 0 : 1), 0);
  const target = Math.min(gap, unseenTotal);
  if (target > 0) {
    let seenUnseen = 0;
    for (let i = 0; i < next.length; i++) {
      if (!shownIds.has(next[i].id)) seenUnseen++;
      if (seenUnseen === target) {
        insertAt = Math.max(insertAt, i + 1);
        break;
      }
    }
  }

  next.splice(Math.min(insertAt, next.length), 0, card);
  return next;
}
