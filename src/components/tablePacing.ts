// Presentation pacing for the table. The engine (and the server) can apply several moves at once, e.g. three
// bots answering your card in one go. This hook diffs consecutive player views and replays what happened
// step by step: the deal, one card at a time, a pause on each finished trick, speech bubbles for calls, and a
// round result on the felt. It never changes game state, only what is on show.
import { useCallback, useEffect, useRef, useState } from 'react';
import { RANK_NAME, SUIT_LABEL } from '../engine/cards.ts';
import type { PlayerView, RoundSummary, Seat, Team, TrickCard } from '../engine/types.ts';

export const PACE = {
  /** Another player's card lands on the felt. */
  card: 1250,
  ownCard: 450,
  trickHold: 1900,
  trickCollect: 550,
  /** A call (Schlag, Trumpf, Bieten, Halten…) stays alone on stage this long. */
  say: 1500,
  bubble: 2600,
  /** The round result on the felt continues by itself after this long. */
  roundAuto: 6500,
  /** Dealing animation (cards flying to the seats). */
  deal: 1100,
  /** How long the dealer may play with the deck before it deals itself. */
  shuffleWait: 8000,
};

export type Step =
  | { kind: 'card'; cards: TrickCard[]; mine: boolean }
  | { kind: 'trick'; cards: TrickCard[]; winner: Seat; tricksWon: Record<Team, number> }
  | { kind: 'say'; seat: Seat | null; text: string; hot?: boolean; bids?: number; stake?: number }
  | { kind: 'round'; summary: RoundSummary }
  | { kind: 'deal'; dealer: Seat };

export interface Dealing {
  dealer: Seat;
  /** You deal: the deck waits for you to shuffle and deal (or deals itself after a while). */
  interactive: boolean;
  phase: 'deck' | 'dealing';
}

export interface Stage {
  /** Cards on the felt while replaying (null = show the live trick). */
  trick: TrickCard[] | null;
  winner: Seat | null;
  collecting: boolean;
  tricksWon: Record<Team, number> | null;
  scores: Record<Team, number> | null;
  round: RoundSummary | null;
  /** Between a round's end and the new deal nobody holds cards. */
  hideCards: boolean;
  dealing: Dealing | null;
  /** How many of this round's bids are already announced (null = all). */
  bids: number | null;
  stake: number | null;
}

const IDLE: Stage = {
  trick: null,
  winner: null,
  collecting: false,
  tricksWon: null,
  scores: null,
  round: null,
  hideCards: false,
  dealing: null,
  bids: null,
  stake: null,
};

function schlagText(view: PlayerView): string {
  return view.round.schlag ? `${RANK_NAME[view.round.schlag]}!` : 'Schlag!';
}

function trumpfText(view: PlayerView): string {
  return view.round.trumpf ? `${SUIT_LABEL[view.round.trumpf]}!` : 'Trumpf!';
}

function nameOf(view: PlayerView, seat: Seat, capital = true): string {
  if (seat === view.mySeat) return capital ? 'Du' : 'du';
  return view.seats[seat].name;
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

  // Bids, in order, each with its own call. `bids` lets the table show the bid marker in step with the call.
  const bids = round.bids ?? [];
  const before = prev?.bids?.length ?? 0;
  bids.slice(before).forEach((bid, i) => {
    const count = before + i + 1;
    if (bid.auto) {
      const deferred = round.deferredBid ?? (round.pendingBid?.auto ? round.pendingBid : null);
      const decider = deferred?.decider ?? null;
      const who = decider === null || decider === undefined ? '' : ` – ${nameOf(next, decider)} ${decider === next.mySeat ? 'entscheidest' : 'entscheidet'} beim ersten Zug`;
      steps.push({ kind: 'say', seat: null, text: `Gestrichen: es geht um ${bid.to}${who}`, hot: true, bids: count });
    } else if (bid.seat !== null) {
      steps.push({ kind: 'say', seat: bid.seat, text: `Bieten – ${bid.to}!`, hot: true, bids: count });
    }
  });

  if (prev && round.stake > prev.stake) {
    steps.push({ kind: 'say', seat: null, text: `Gehalten – es geht um ${round.stake}`, hot: true, stake: round.stake });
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

/** A new round: deal, then whatever already happened in it. */
function newRoundSteps(next: PlayerView, me: Seat): Step[] {
  const steps: Step[] = [{ kind: 'deal', dealer: next.round.dealer }, ...callSteps(null, next)];
  if (next.round.trickWinners.length === 0) {
    let cards: TrickCard[] = [];
    for (const tc of next.round.current.cards) {
      cards = [...cards, tc];
      steps.push({ kind: 'card', cards, mine: tc.seat === me });
    }
  }
  return steps;
}

export function diffViews(prev: PlayerView, next: PlayerView): Step[] {
  if (next.version <= prev.version) return [];
  const me = next.mySeat;
  const finished = next.history.length - prev.history.length;

  if (finished === 0 && prev.round.number === next.round.number) {
    // Bid and card order inside one update is not recorded; calls first, then cards, reads naturally.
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
    if (next.gamePhase === 'playing') steps.push(...newRoundSteps(next, me));
    return steps;
  }
  return [];
}

/** First view of a table that has just been dealt: show the deal too. */
export function isFreshDeal(view: PlayerView): boolean {
  return (
    view.gamePhase === 'playing' &&
    view.history.length === 0 &&
    view.version <= 3 &&
    view.round.phase !== 'play' &&
    (view.round.redeals ?? 0) === 0
  );
}

export interface Pacing {
  stage: Stage;
  bubbles: Partial<Record<Seat, { text: string; hot: boolean; id: number }>>;
  banner: { text: string; hot: boolean; id: number } | null;
  /** True while the replay is still catching up with the live state: lock the controls. */
  busy: boolean;
  dismissRound: () => void;
  /** The dealer is done shuffling: deal now. */
  deal: () => void;
}

export function useTablePacing(view: PlayerView): Pacing {
  const prevRef = useRef<PlayerView | null>(null);
  const queue = useRef<Step[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const running = useRef(false);
  const waiting = useRef<'round' | 'deck' | null>(null);
  const bubbleTimers = useRef<Record<string, number>>({});
  const bubbleId = useRef(0);
  const [stage, setStage] = useState<Stage>(IDLE);
  const [busy, setBusy] = useState(false);
  const [bubbles, setBubbles] = useState<Pacing['bubbles']>({});
  const [banner, setBanner] = useState<Pacing['banner']>(null);
  const dealRef = useRef<() => void>(() => undefined);
  const me = view.mySeat;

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
    waiting.current = null;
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
        setStage((s) => ({
          ...s,
          bids: step.bids ?? s.bids,
          stake: step.stake ?? s.stake,
        }));
        next(PACE.say);
        break;
      case 'round':
        waiting.current = 'round';
        setStage((s) => ({
          ...s,
          trick: [],
          winner: null,
          collecting: false,
          round: step.summary,
          scores: step.summary.scoresAfter,
          hideCards: true,
          bids: 0,
          stake: 2,
        }));
        timer.current = window.setTimeout(() => {
          if (waiting.current === 'round') {
            setStage((s) => ({ ...s, round: null, tricksWon: { A: 0, B: 0 } }));
            advance();
          }
        }, PACE.roundAuto);
        break;
      case 'deal': {
        const interactive = step.dealer === me;
        const dealNow = () => {
          setStage((s) => ({ ...s, round: null, hideCards: true, dealing: { dealer: step.dealer, interactive, phase: 'dealing' } }));
          timer.current = window.setTimeout(() => {
            setStage((s) => ({ ...s, hideCards: false, dealing: null, tricksWon: { A: 0, B: 0 }, scores: null }));
            advance();
          }, PACE.deal);
        };
        if (interactive) {
          waiting.current = 'deck';
          setStage((s) => ({ ...s, round: null, hideCards: true, bids: 0, stake: 2, dealing: { dealer: step.dealer, interactive, phase: 'deck' } }));
          timer.current = window.setTimeout(() => {
            if (waiting.current === 'deck') {
              waiting.current = null;
              dealNow();
            }
          }, PACE.shuffleWait);
          dealRef.current = () => {
            if (waiting.current !== 'deck') return;
            waiting.current = null;
            window.clearTimeout(timer.current);
            dealNow();
          };
        } else {
          setStage((s) => ({ ...s, bids: 0, stake: 2 }));
          dealNow();
        }
        break;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [say, me]);

  const dismissRound = useCallback(() => {
    if (waiting.current !== 'round') return;
    waiting.current = null;
    setStage((s) => ({ ...s, round: null, tricksWon: { A: 0, B: 0 } }));
    advance();
  }, [advance]);

  const deal = useCallback(() => dealRef.current(), []);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = view;
    if (!prev) {
      if (isFreshDeal(view)) {
        // The calls already made are on show in the live view; only the deal needs replaying.
        queue.current.push({ kind: 'deal', dealer: view.round.dealer });
        advance();
      }
      return;
    }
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
        bids: prev.round.bids?.length ?? 0,
        stake: prev.round.stake,
      }));
    }
    queue.current.push(...steps);
    if (!running.current) advance();
  }, [view, advance]);

  useEffect(
    () => () => {
      // Reset completely: a remount (React StrictMode, route change) starts the replay from scratch.
      window.clearTimeout(timer.current);
      Object.values(bubbleTimers.current).forEach((t) => window.clearTimeout(t));
      queue.current = [];
      running.current = false;
      waiting.current = null;
      prevRef.current = null;
    },
    [],
  );

  return { stage, bubbles, banner, busy, dismissRound, deal };
}
