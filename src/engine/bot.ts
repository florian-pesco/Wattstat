// Heuristic Watten bot. It only uses information its seat could legitimately know:
// its own hand, cut/deal peeks, cards played this round, trick winners, and Schlag/Trumpf
// only if it is an announcer (or the table plays open). Blind bots infer Schlag/Trumpf candidates
// from trick outcomes, like a human "Blinder" does.
import { cardPower, cardRole, nextRandom, RANKS, rankValue, sameCard, SUITS, trickWinnerIndex } from './cards.ts';
import { applyAction, knowsAnnouncement, legalActions, nextBotActor, teamOf, weliTrump } from './rules.ts';
import type { Action, Card, EngineEvent, MatchState, Outcome, Rank, Seat, Suit } from './types.ts';

interface Candidate {
  schlag: Rank;
  trumpf: Suit;
  /** Table option "Weli = kleinster Trumpf" (same for every candidate, carried along for the power functions). */
  weli: boolean;
}

const MAX_BOT_STEPS = 400;

function botRandom(state: MatchState, seat: number, salt: number): number {
  const [value] = nextRandom((state.seed ^ Math.imul(state.version + 1, 2654435761) ^ Math.imul(seat + 1, 40503) ^ salt) >>> 0);
  return value;
}

/** Schlag/Trumpf combinations consistent with what `seat` has observed this round. */
export function candidateAnnouncements(state: MatchState, seat: Seat): Candidate[] {
  const round = state.round;
  const weli = weliTrump(state);
  if (knowsAnnouncement(state, seat) && round.schlag && round.trumpf) {
    return [{ schlag: round.schlag, trumpf: round.trumpf, weli }];
  }
  const hand = round.hands[seat];
  const candidates: Candidate[] = [];
  for (const schlag of RANKS) {
    // The Schlag announcer had to hold a card of that rank — impossible if we hold every copy.
    const copies = schlag === '6' ? 1 : 4;
    const mine = hand.filter((c) => c.rank === schlag).length + round.peeks[seat].filter((c) => c.rank === schlag).length;
    if (mine >= copies) continue;
    for (const trumpf of SUITS) {
      const consistent = round.tricks.every((trick) => {
        const index = trickWinnerIndex(trick.cards.map((c) => c.card), schlag, trumpf, weli);
        return trick.cards[index].seat === trick.winner;
      });
      if (consistent) candidates.push({ schlag, trumpf, weli });
    }
  }
  return candidates.length > 0 ? candidates : RANKS.flatMap((schlag) => SUITS.map((trumpf) => ({ schlag, trumpf, weli })));
}

/** Expected "rank in the game" of a card across candidates, 0..500. */
function strength(card: Card, candidates: Candidate[]): number {
  let total = 0;
  for (const c of candidates) total += cardPower(card, 0, card.suit, c.schlag, c.trumpf, c.weli);
  return total / candidates.length;
}

function chooseSchlag(hand: Card[]): Rank {
  let best: Rank = hand[0].rank;
  let bestScore = -1;
  for (const rank of new Set(hand.map((c) => c.rank))) {
    const count = hand.filter((c) => c.rank === rank).length;
    const score = rank === '6' ? 25 : count * 10 + rankValue(rank) * 0.5;
    if (score > bestScore) {
      bestScore = score;
      best = rank;
    }
  }
  return best;
}

function chooseTrumpf(hand: Card[], schlag: Rank, weli: boolean): Suit {
  let best: Suit = hand[0].suit;
  let bestScore = -1;
  for (const suit of new Set(hand.map((c) => c.suit))) {
    let score = 0;
    for (const card of hand) {
      const role = cardRole(card, schlag, suit, weli);
      score += role === 'guter' ? 7 : role === 'rechter' ? 6 : role === 'blinder' ? 3 : role === 'trumpf' ? 1.5 + rankValue(card.rank) / 8 : 0;
    }
    if (score > bestScore) {
      bestScore = score;
      best = suit;
    }
  }
  return best;
}

/** Rough count of tricks this hand can still take. */
function expectedTricks(hand: Card[], candidates: Candidate[]): number {
  let tricks = 0;
  for (const card of hand) {
    const value = strength(card, candidates);
    if (value >= 400) tricks += 1;
    else if (value >= 280) tricks += 0.75;
    else if (value >= 205 + 4) tricks += 0.4;
  }
  return tricks;
}

function choosePlay(state: MatchState, seat: Seat, legal: Card[], candidates: Candidate[]): Card {
  const round = state.round;
  const trick = round.current.cards;
  const byStrength = [...legal].sort((a, b) => strength(a, candidates) - strength(b, candidates));
  const weakest = byStrength[0];
  const strongest = byStrength[byStrength.length - 1];

  if (trick.length === 0) {
    // Lead with a sure winner if we have one, otherwise probe with the weakest card.
    return strength(strongest, candidates) >= 400 ? strongest : weakest;
  }

  const ledSuit = trick[0].card.suit;
  const isLast = trick.length === 3;
  let partnerWinning = 0;
  const winChance = new Map<Card, number>();
  for (const cand of candidates) {
    const powers = trick.map((t, i) => cardPower(t.card, i, ledSuit, cand.schlag, cand.trumpf, cand.weli));
    const bestIndex = powers.indexOf(Math.max(...powers));
    if (teamOf(trick[bestIndex].seat) === teamOf(seat)) partnerWinning += 1;
    for (const card of legal) {
      const power = cardPower(card, trick.length, ledSuit, cand.schlag, cand.trumpf, cand.weli);
      if (power > powers[bestIndex]) winChance.set(card, (winChance.get(card) ?? 0) + 1);
    }
  }
  partnerWinning /= candidates.length;

  if (partnerWinning >= 0.6 && (isLast || partnerWinning >= 0.9)) return weakest;

  const winners = byStrength.filter((card) => (winChance.get(card) ?? 0) / candidates.length >= 0.6);
  if (winners.length > 0) return winners[0];
  return weakest;
}

/** How good a hand is for announcing: the best Schlag/Trumpf it could name (Schlag fixed if already known). ~0..25 */
export function announceStrength(hand: Card[], knownSchlag: Rank | null, weli = false): number {
  const ranks = knownSchlag ? [knownSchlag] : [...new Set(hand.map((c) => c.rank))];
  let best = 0;
  for (const schlag of ranks) {
    for (const trumpf of new Set(hand.map((c) => c.suit))) {
      let score = 0;
      for (const card of hand) {
        const role = cardRole(card, schlag, trumpf, weli);
        score += role === 'guter' ? 7 : role === 'rechter' ? 6 : role === 'blinder' ? 3.5 : role === 'trumpf' ? 1.5 + rankValue(card.rank) / 8 : 0;
      }
      best = Math.max(best, score);
    }
  }
  return best;
}

export function botAction(state: MatchState, seat: Seat): Action {
  const round = state.round;
  const legal = legalActions(state, seat);
  const hand = round.hands[seat];

  if (legal.canAnswerSchoenere) {
    // They want new cards because theirs are poor. Swap only if mine are poor too.
    const mine = announceStrength(hand, round.phase === 'trumpf' ? round.schlag : null, weliTrump(state));
    return mine < 10.5 || (mine < 13 && botRandom(state, seat, 23) < 0.35) ? { type: 'schoenere_accept' } : { type: 'schoenere_decline' };
  }
  if (legal.canSchoenere) {
    const mine = announceStrength(hand, round.phase === 'trumpf' ? round.schlag : null, weliTrump(state));
    if (mine < 5.5 && botRandom(state, seat, 29) < 0.7) return { type: 'schoenere' };
  }

  if (legal.schlagOptions.length > 0) return { type: 'schlag', rank: chooseSchlag(hand) };
  if (legal.trumpfOptions.length > 0) return { type: 'trumpf', suit: chooseTrumpf(hand, round.schlag!, weliTrump(state)) };

  const candidates = candidateAnnouncements(state, seat);
  const team = teamOf(seat);
  const opponent = team === 'A' ? 'B' : 'A';
  const own = round.tricksWon[team];
  const theirs = round.tricksWon[opponent];
  const mine = expectedTricks(hand, candidates);

  if (legal.canRespond) {
    const pending = round.pendingBid!;
    // Partner contributes roughly half a trick on average.
    const potential = own + mine + 0.8 - theirs * 0.5;
    const bluffing = botRandom(state, seat, 7) < 0.15;
    if (theirs >= 2 && own === 0 && mine < 1.5) return { type: 'fold' };
    const threshold = pending.auto ? 1.4 : 1.7;
    return potential >= threshold || bluffing ? { type: 'hold' } : { type: 'fold' };
  }

  if (legal.cards.length > 0) {
    if (legal.canBid && round.stake < 5) {
      const confident = own + mine >= 3 || (own + mine >= 2.6 && botRandom(state, seat, 13) < 0.5);
      const bluff = round.stake === 2 && botRandom(state, seat, 17) < 0.06;
      if (confident || bluff) return { type: 'bid' };
    }
    return { type: 'play', card: choosePlay(state, seat, legal.cards, candidates) };
  }

  // Should not happen: nextBotActor only asks bots that have something to do.
  return { type: 'give_up' };
}

/** Let bots act until a human has to decide (or the game ends). */
export function advanceBots(input: MatchState): Outcome {
  let state = input;
  const events: EngineEvent[] = [];
  for (let step = 0; step < MAX_BOT_STEPS; step++) {
    const seat = nextBotActor(state);
    if (seat === null) break;
    const action = botAction(state, seat);
    let outcome: Outcome;
    try {
      outcome = applyAction(state, seat, action);
    } catch {
      // A bot must never stall the table: fall back to any legal card / holding.
      const legal = legalActions(state, seat);
      const fallback: Action = legal.canRespond
        ? { type: 'hold' }
        : legal.cards.length > 0
          ? { type: 'play', card: legal.cards[0] }
          : { type: 'give_up' };
      outcome = applyAction(state, seat, fallback);
    }
    state = outcome.state;
    events.push(...outcome.events);
  }
  return { state, events };
}

export function containsCard(cards: Card[], card: Card): boolean {
  return cards.some((c) => sameCard(c, card));
}
