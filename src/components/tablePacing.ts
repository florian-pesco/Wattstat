// Presentation pacing for the table. The engine (and the server) can apply several moves at once, e.g. three
// bots answering your card in one go. This hook diffs consecutive player views and replays what happened
// step by step: one card at a time, a pause on each finished trick, speech bubbles for calls, and a
// round-end reveal that waits for the player. It never changes game state, only what is on show.
import { useCallback, useEffect, useRef, useState } from 'react';
import { RANK_NAME, SUIT_LABEL } from '../engine/cards.ts';
import type { PlayerView, RoundSummary, Seat, Team, TrickCard } from '../engine/types.ts';

export const PACE = {
  card: 950,
  ownCard: 500,
  trickHold: 2100,
  trickCollect: 450,
  say: 1150,
  roundAuto: 9000,
  bubble: 2200,
};

export type Step =
  | { kind: 'card'; cards: TrickCard[]; mine: boolean }
  | { kind: 'trick'; cards: TrickCard[]; winner: Seat; tricksWon: Record<Team, number> }
  | { kind: 'say'; seat: Seat | null; text: string; hot?: boolean }
  | { kind: 'round'; summary: RoundSummary };

export interface Stage {
  /** Cards on the felt while replaying (null = show the live trick). */
  trick: TrickCard[] | null;
  winner: Seat | null;
  collecting: boolean;
  tricksWon: Record<Team, number> | null;
  scores: Record<Team, number> | null;
  round: RoundSummary | null;
}

const IDLE: Stage = { trick: null, winner: null, collecting: false, tricksWon: null, scores: null, round: null };

function schlagText(view: PlayerView): string {
  return view.round.schlag ? `${RANK_NAME[view.round.schlag]}!` : 'Schlag!';
}

function trumpfText(view: PlayerView): string {
  return view.round.trumpf ? `${SUIT_LABEL[view.round.trumpf]}!` : 'Trumpf!';
}

/** Calls made between two views of the same round (announcements, Schönere, bids). */
function callSteps(prev: PlayerView['round'] | null, next: PlayerView): Step[] {
  const steps: Step[] = [];
  const round = next.round;
  const prevSchoenere = prev?.schoenere ?? null;
  const prevRedeals = prev?.redeals ?? 0;
  const prevPhase = prev?.phase ?? 'schlag';

  if (!prevSchoenere && round.schoenere) {
    steps.push({ kind: 'say', seat: round.schoenere.by, text: 'Schönere?' });
  } else if (prevSchoenere && !round.schoenere) {
    steps.push({ kind: 'say', seat: prevSchoenere.by, text: 'Schönere?' });
    steps.push({ kind: 'say', seat: prevSchoenere.to, text: round.redeals > prevRedeals ? 'Passt, neue Karten!' : 'Na, behalten!' });
  } else if (round.redeals > prevRedeals) {
    steps.push({ kind: 'say', seat: null, text: 'Schönere – die Ansager kriegen neue Karten' });
  }

  const pastSchlag = round.phase !== 'schlag';
  if (pastSchlag && (prevPhase === 'schlag' || round.redeals > prevRedeals)) {
    steps.push({ kind: 'say', seat: round.schlagSeat, text: schlagText(next) });
  }
  if ((round.phase === 'play' || round.phase === 'done') && (prevPhase === 'schlag' || prevPhase === 'trumpf')) {
    steps.push({ kind: 'say', seat: round.trumpfSeat, text: trumpfText(next) });
  }

  const pending = round.pendingBid;
  if (pending && (!prev?.pendingBid || prev.pendingBid.to !== pending.to)) {
    steps.push(
      pending.auto || pending.seat === null
        ? { kind: 'say', seat: null, text: `Gestrichen – es geht automatisch um ${pending.to}`, hot: true }
        : { kind: 'say', seat: pending.seat, text: `Bieten – ${pending.to}!`, hot: true },
    );
  }
  if (prev && round.stake > prev.stake) {
    steps.push({ kind: 'say', seat: null, text: `Gehalten – es geht um ${round.stake}`, hot: true });
  }
  return steps;
}

/** Cards newly on the table between two views of the same round. */
function cardSteps(prev: PlayerView, next: PlayerView, me: Seat): Step[] {
  const steps: Step[] = [];
  const before = prev.round.current.cards;
  const prevTricks = prev.round.trickWinners.length;
  const nextTricks = next.round.trickWinners.length;
  const push = (base: TrickCard[], added: TrickCard[]) => {
    let cards = base;
    for (const tc of added) {
      cards = [...cards, tc];
      steps.push({ kind: 'card', cards, mine: tc.seat === me });
    }
    return cards;
  };

  if (nextTricks === prevTricks) {
    push(before, next.round.current.cards.slice(before.length));
  } else if (nextTricks === prevTricks + 1 && next.round.lastTrick && next.round.lastTrick.index === prevTricks) {
    const last = next.round.lastTrick;
    const full = push(before, last.cards.slice(before.length));
    steps.push({ kind: 'trick', cards: full, winner: last.winner as Seat, tricksWon: next.round.tricksWon });
    push([], next.round.current.cards);
  }
  return steps;
}

export function diffViews(prev: PlayerView, next: PlayerView): Step[] {
  if (next.version <= prev.version) return [];
  const me = next.mySeat;
  const finished = next.history.length - prev.history.length;

  if (finished === 0 && prev.round.number === next.round.number) {
    return [...callSteps(prev.round, next), ...cardSteps(prev, next, me)];
  }

  if (finished >= 1) {
    const summaries = next.history.slice(prev.history.length);
    const summary = summaries[0];
    const steps: Step[] = [];
    if (summary.number === prev.round.number) {
      const last = next.round.lastTrick;
      const prevTricks = prev.round.trickWinners.length;
      if (summaries.length === 1 && summary.reason === 'tricks' && last && last.index === -1 && prevTricks === summary.tricksWon.A + summary.tricksWon.B - 1) {
        let cards = prev.round.current.cards;
        for (const tc of last.cards.slice(cards.length)) {
          cards = [...cards, tc];
          steps.push({ kind: 'card', cards, mine: tc.seat === me });
        }
        steps.push({ kind: 'trick', cards, winner: last.winner as Seat, tricksWon: summary.tricksWon });
      } else if (summary.reason === 'fold') {
        steps.push({ kind: 'say', seat: null, text: 'Gegangen!' });
      } else if (summary.reason === 'give_up') {
        steps.push({ kind: 'say', seat: null, text: 'Aufgegeben!' });
      }
    }
    // Rounds can also end without anyone at this seat acting (e.g. bots folding an automatic bid).
    for (const s of summaries) steps.push({ kind: 'round', summary: s });
    if (next.gamePhase === 'playing') {
      steps.push(...callSteps(null, next));
      if (next.round.trickWinners.length === 0) {
        let cards: TrickCard[] = [];
        for (const tc of next.round.current.cards) {
          cards = [...cards, tc];
          steps.push({ kind: 'card', cards, mine: tc.seat === me });
        }
      }
    }
    return steps;
  }
  return [];
}

export interface Pacing {
  stage: Stage;
  bubbles: Partial<Record<Seat, { text: string; hot: boolean; id: number }>>;
  banner: { text: string; hot: boolean; id: number } | null;
  /** True while the replay is still catching up with the live state: lock the controls. */
  busy: boolean;
  dismissRound: () => void;
}

export function useTablePacing(view: PlayerView): Pacing {
  const prevRef = useRef<PlayerView | null>(null);
  const queue = useRef<Step[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const running = useRef(false);
  const waitingRound = useRef(false);
  const bubbleTimers = useRef<Record<string, number>>({});
  const bubbleId = useRef(0);
  const [stage, setStage] = useState<Stage>(IDLE);
  const [busy, setBusy] = useState(false);
  const [bubbles, setBubbles] = useState<Pacing['bubbles']>({});
  const [banner, setBanner] = useState<Pacing['banner']>(null);

  const say = useCallback((seat: Seat | null, text: string, hot = false) => {
    const id = ++bubbleId.current;
    const key = seat === null ? 'banner' : String(seat);
    if (seat === null) setBanner({ text, hot, id });
    else setBubbles((current) => ({ ...current, [seat]: { text, hot, id } }));
    window.clearTimeout(bubbleTimers.current[key]);
    bubbleTimers.current[key] = window.setTimeout(() => {
      if (seat === null) setBanner((current) => (current?.id === id ? null : current));
      else setBubbles((current) => (current[seat]?.id === id ? { ...current, [seat]: undefined } : current));
    }, PACE.bubble);
  }, []);

  const advance = useCallback(() => {
    window.clearTimeout(timer.current);
    const step = queue.current.shift();
    if (!step) {
      running.current = false;
      setBusy(false);
      setStage(IDLE);
      return;
    }
    running.current = true;
    setBusy(true);
    const next = (ms: number) => {
      timer.current = window.setTimeout(advance, ms);
    };
    switch (step.kind) {
      case 'card':
        setStage((s) => ({ ...s, trick: step.cards, winner: null, collecting: false }));
        next(step.mine ? PACE.ownCard : PACE.card);
        break;
      case 'trick':
        setStage((s) => ({ ...s, trick: step.cards, winner: step.winner, collecting: false }));
        timer.current = window.setTimeout(() => {
          setStage((s) => ({ ...s, collecting: true, tricksWon: step.tricksWon }));
          timer.current = window.setTimeout(() => {
            setStage((s) => ({ ...s, trick: [], winner: null, collecting: false }));
            advance();
          }, PACE.trickCollect);
        }, PACE.trickHold);
        break;
      case 'say':
        say(step.seat, step.text, step.hot);
        next(PACE.say);
        break;
      case 'round':
        waitingRound.current = true;
        setStage((s) => ({ ...s, trick: [], winner: null, collecting: false, round: step.summary, scores: step.summary.scoresAfter }));
        timer.current = window.setTimeout(() => {
          if (waitingRound.current) {
            waitingRound.current = false;
            setStage((s) => ({ ...s, round: null, tricksWon: { A: 0, B: 0 } }));
            advance();
          }
        }, PACE.roundAuto);
        break;
    }
  }, [say]);

  const dismissRound = useCallback(() => {
    if (!waitingRound.current) return;
    waitingRound.current = false;
    setStage((s) => ({ ...s, round: null, tricksWon: { A: 0, B: 0 } }));
    advance();
  }, [advance]);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = view;
    if (!prev) return;
    if (prev.mySeat !== view.mySeat || view.version < prev.version) {
      queue.current = [];
      return;
    }
    const steps = diffViews(prev, view);
    if (steps.length === 0) return;
    if (!running.current) {
      // Freeze what was on show before the new steps play out.
      setStage((s) => ({
        ...s,
        trick: prev.round.current.cards,
        tricksWon: prev.round.tricksWon,
        scores: prev.scores,
      }));
    }
    queue.current.push(...steps);
    if (!running.current) advance();
  }, [view, advance]);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      Object.values(bubbleTimers.current).forEach((t) => window.clearTimeout(t));
    },
    [],
  );

  return { stage, bubbles, banner, busy, dismissRound };
}
