// Authoritative Watten rules (South Tyrolean Blindwatten by default).
// Sources: watten.org/hilfe, watten-suedtirol.com rules PDF, de.wikipedia "Watten (Kartenspiel)", pagat.com.
// See docs/RULES.md for the full spec and the decisions taken where sources disagree.
import { cardId, cardRole, fullDeck, isTrumpLead, sameCard, shuffle, trickWinnerIndex } from './cards.ts';
import type {
  Action,
  Card,
  EngineEvent,
  LegalActions,
  MatchState,
  Outcome,
  PendingBid,
  Rank,
  RoundState,
  Seat,
  SeatInfo,
  Suit,
  TableOptions,
  Team,
} from './types.ts';

export class EngineError extends Error {}

/** Bump when rules or bot behaviour change; logged in match_start so datasets stay interpretable. */
export const ENGINE_VERSION = '2026.12.15-1';

export const BASE_STAKE = 2;
export const MAX_STAKE = 15;
export const TRICKS_TO_WIN = 3;

export const DEFAULT_OPTIONS: TableOptions = { blind: true, gestrichenRule: 'house', weli: 'schell', autoBidAnswer: 'first_turn' };

/** Options of tables created before an option existed; replays of old logs must use these. */
export const LEGACY_OPTIONS: Pick<TableOptions, 'weli' | 'autoBidAnswer'> = { weli: 'schell', autoBidAnswer: 'ansage' };

export function weliTrump(state: Pick<MatchState, 'options'>): boolean {
  return state.options.weli === 'trumpf';
}

export function teamOf(seat: number): Team {
  return seat % 2 === 0 ? 'A' : 'B';
}

export function otherTeam(team: Team): Team {
  return team === 'A' ? 'B' : 'A';
}

export function nextSeat(seat: number, offset = 1): Seat {
  return ((seat + offset) % 4) as Seat;
}

export function isGestrichen(score: number, target: number): boolean {
  return score >= target - 2;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export interface NewMatchInput {
  targetScore: 11 | 15 | 18;
  seats: SeatInfo[];
  seed: number;
  firstDealer: number;
  options?: Partial<TableOptions>;
  startedAt?: string;
}

export function newMatchState(input: NewMatchInput): Outcome {
  const options = { ...DEFAULT_OPTIONS, ...(input.options ?? {}) };
  const base: MatchState = {
    version: 1,
    options,
    targetScore: input.targetScore,
    seats: input.seats.map((s) => ({ ...s })),
    seed: input.seed >>> 0,
    rng: input.seed >>> 0,
    startedAt: input.startedAt ?? new Date().toISOString(),
    scores: { A: 0, B: 0 },
    phase: 'playing',
    winner: null,
    // placeholder, replaced right below
    round: null as unknown as RoundState,
    history: [],
  };
  const events: EngineEvent[] = [
    {
      seat: null,
      type: 'match_start',
      payload: {
        targetScore: base.targetScore,
        options,
        engineVersion: ENGINE_VERSION,
        seed: base.seed,
        firstDealer: input.firstDealer % 4,
        startedAt: base.startedAt,
        seats: base.seats.map((s) => ({ name: s.name, isBot: s.isBot, userId: s.userId })),
      },
    },
  ];
  events.push(...dealRound(base, (input.firstDealer % 4) as Seat, 1));
  return { state: base, events };
}

/** Shuffle, cut, deal 5 each. Mutates `state.round` and `state.rng`. */
function dealRound(state: MatchState, dealer: Seat, number: number): EngineEvent[] {
  const [deck, rng] = shuffle(fullDeck(), state.rng);
  state.rng = rng;

  const hands: Card[][] = [[], [], [], []];
  // Dealing starts left of the dealer (the next seat in play order).
  for (let i = 0; i < 4; i++) {
    const seat = nextSeat(dealer, i + 1);
    hands[seat] = deck.slice(i * 5, i * 5 + 5);
  }
  const stockTop = deck[20];
  const bottom = deck[deck.length - 1];
  const cutter = nextSeat(dealer, 3); // player to the dealer's right cuts and sees the bottom card
  const peeks: Card[][] = [[], [], [], []];
  peeks[cutter] = [bottom];
  peeks[dealer] = [stockTop, bottom];

  const schlagSeat = nextSeat(dealer, 1);
  state.round = {
    number,
    dealer,
    schlagSeat,
    trumpfSeat: dealer,
    phase: 'schlag',
    hands: hands.map((h) => [...h]),
    initialHands: hands.map((h) => [...h]),
    peeks,
    schlag: null,
    trumpf: null,
    stake: BASE_STAKE,
    lastBidTeam: null,
    pendingBid: null,
    deferredBid: null,
    bids: [],
    schoenere: null,
    schoenereAsked: [],
    redeals: 0,
    tricks: [],
    current: { leader: schlagSeat, cards: [], winner: null },
    turn: schlagSeat,
    tricksWon: { A: 0, B: 0 },
    result: null,
  };

  return [
    {
      seat: null,
      type: 'deal',
      payload: { round: number, dealer, hands, peeks, scores: { ...state.scores } },
    },
  ];
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function knowsAnnouncement(state: MatchState, seat: number): boolean {
  const round = state.round;
  return !state.options.blind || seat === round.schlagSeat || seat === round.trumpfSeat || round.phase === 'done';
}

function bidBlockedReason(state: MatchState, seat: Seat): string | null {
  const round = state.round;
  const team = teamOf(seat);
  if (state.phase !== 'playing' || round.phase !== 'play') return 'Bieten geht erst nach der Ansage.';
  if (round.pendingBid) return 'Es läuft schon ein Gebot.';
  if (round.deferredBid) return `Es geht schon automatisch um ${round.deferredBid.to}.`;
  if (isGestrichen(state.scores[team], state.targetScore)) return 'Ihr seid gestrichen – bieten verboten.';
  if (round.lastBidTeam === team) return 'Ihr habt zuletzt geboten – jetzt sind die anderen dran.';
  if (round.stake >= MAX_STAKE) return 'Höher geht es nicht.';
  return null;
}

export function legalCards(state: MatchState, seat: Seat): Card[] {
  const round = state.round;
  if (state.phase !== 'playing' || round.phase !== 'play' || round.pendingBid || round.turn !== seat) return [];
  const hand = round.hands[seat];
  if (round.current.cards.length === 0) return [...hand];

  const schlag = round.schlag!;
  const trumpf = round.trumpf!;
  const led = round.current.cards[0].card;
  // Trumpfzwang: when a trump is led, players who know the trump (the announcers in Blindwatten, everyone
  // in open play) must play a trump or beat it with a Schlag. Rechter and Guter can never be forced out.
  const weli = weliTrump(state);
  if (!isTrumpLead(led, schlag, trumpf, weli) || !knowsAnnouncement(state, seat)) return [...hand];
  // The duty is triggered by holding a plain trump. Then any trump, a Blinde (stechen), the Rechter or the Guter
  // may be played. Rechter/Guter alone never force anything, and neither does a Blinde alone.
  const roles = hand.map((card) => cardRole(card, schlag, trumpf, weli));
  if (!roles.includes('trumpf')) return [...hand];
  return hand.filter((_, i) => roles[i] !== 'plain');
}

/** The announcer whose announcement is due now (null outside the announcing phases). */
function announcerOnTurn(round: RoundState): Seat | null {
  if (round.phase === 'schlag') return round.schlagSeat;
  if (round.phase === 'trumpf') return round.trumpfSeat;
  return null;
}

/** Schönere: before announcing, an announcer may ask the opposing announcer once per round for new cards. */
export function canAskSchoenere(state: MatchState, seat: Seat): boolean {
  const round = state.round;
  if (state.phase !== 'playing' || round.schoenere) return false;
  if (announcerOnTurn(round) !== seat) return false;
  return !(round.schoenereAsked ?? []).includes(seat);
}

export function legalActions(state: MatchState, seat: Seat): LegalActions {
  const round = state.round;
  const team = teamOf(seat);
  const hand = round.hands[seat] ?? [];
  const playing = state.phase === 'playing';
  const blocked = bidBlockedReason(state, seat);
  const asking = Boolean(round.schoenere);
  return {
    cards: legalCards(state, seat),
    schlagOptions:
      playing && !asking && round.phase === 'schlag' && round.schlagSeat === seat ? uniqueRanks(hand) : [],
    trumpfOptions:
      playing && !asking && round.phase === 'trumpf' && round.trumpfSeat === seat ? uniqueSuits(hand) : [],
    canBid: blocked === null,
    bidBlockedReason: blocked,
    canRespond: playing && round.phase === 'play' && mayAnswerBid(round.pendingBid, seat),
    canGiveUp: playing && round.phase === 'play',
    canSchoenere: canAskSchoenere(state, seat),
    canAnswerSchoenere: playing && round.schoenere?.to === seat,
  };
}

/** May `seat` answer this bid? Opponents of the bidding team; for a deferred automatic bid only its decider. */
function mayAnswerBid(pending: PendingBid | null | undefined, seat: Seat): boolean {
  if (!pending || pending.team === teamOf(seat)) return false;
  return pending.decider === undefined || pending.decider === null || pending.decider === seat;
}

/** Seats that may answer the pending bid. */
function answeringSeats(pending: PendingBid): Seat[] {
  return ([0, 1, 2, 3] as Seat[]).filter((seat) => mayAnswerBid(pending, seat));
}

/** A deferred automatic bid becomes due as soon as its decider is on turn. */
function releaseDeferredBid(round: RoundState): EngineEvent[] {
  const deferred = round.deferredBid;
  if (!deferred || round.phase !== 'play' || round.pendingBid || round.turn !== deferred.decider) return [];
  round.deferredBid = null;
  round.pendingBid = deferred;
  return [{ seat: null, type: 'auto_bid_due', payload: { team: deferred.team, to: deferred.to, decider: deferred.decider } }];
}

function uniqueRanks(hand: Card[]): Rank[] {
  return [...new Set(hand.map((c) => c.rank))];
}

function uniqueSuits(hand: Card[]): Suit[] {
  return [...new Set(hand.map((c) => c.suit))];
}

/** The automatic bid that opens a round when one team is gestrichen and far ahead (null = normal round). */
export function automaticBid(scores: Record<Team, number>, target: number, rule: TableOptions['gestrichenRule']): { team: Team; to: number } | null {
  if (scores.A === scores.B) return null;
  const leader: Team = scores.A > scores.B ? 'A' : 'B';
  const trailing = otherTeam(leader);
  const gap = scores[leader] - scores[trailing];
  const distance = target - scores[leader];

  if (rule === 'house') {
    // Matches the Wattblock's "3 gestrichen" / "4 gestrichen" rule.
    if (distance === 2 && gap >= 3) return { team: trailing, to: 3 };
    if (distance === 1 && gap >= 4) return { team: trailing, to: 4 };
    return null;
  }

  const leaderStruck = isGestrichen(scores[leader], target);
  const trailingStruck = isGestrichen(scores[trailing], target);
  if (leaderStruck && !trailingStruck && gap >= 4) return { team: trailing, to: 4 };
  return null;
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

export function applyAction(input: MatchState, seat: number, action: Action): Outcome {
  if (!(seat >= 0 && seat <= 3)) throw new EngineError('Ungültiger Platz.');
  if (input.phase !== 'playing') throw new EngineError('Das Spiel ist vorbei.');
  const state = clone(input);
  const s = seat as Seat;
  const round = state.round;
  const team = teamOf(s);
  const events: EngineEvent[] = [];
  const controller = state.seats[s]?.isBot ? 'bot' : 'human';

  switch (action?.type) {
    case 'schoenere': {
      if (!canAskSchoenere(state, s)) throw new EngineError('Eine Schönere kannst du gerade nicht verlangen.');
      const to = s === round.schlagSeat ? round.trumpfSeat : round.schlagSeat;
      round.schoenere = { by: s, to };
      round.schoenereAsked = [...(round.schoenereAsked ?? []), s];
      events.push({ seat: s, type: 'schoenere', payload: { to, controller } });
      break;
    }
    case 'schoenere_accept':
    case 'schoenere_decline': {
      const request = round.schoenere;
      if (!request || request.to !== s) throw new EngineError('Niemand hat dich um eine Schönere gefragt.');
      round.schoenere = null;
      if (action.type === 'schoenere_decline') {
        events.push({ seat: s, type: 'schoenere_decline', payload: { by: request.by, controller } });
        break;
      }
      events.push({ seat: s, type: 'schoenere_accept', payload: { by: request.by, controller } });
      events.push(...redealAnnouncers(state));
      break;
    }
    case 'schlag': {
      if (round.schoenere) throw new EngineError('Erst muss die Schönere beantwortet werden.');
      if (round.phase !== 'schlag' || round.schlagSeat !== s) throw new EngineError('Du sagst gerade keinen Schlag an.');
      if (!round.hands[s].some((c) => c.rank === action.rank)) throw new EngineError('Den Schlag musst du selbst in der Hand haben.');
      round.schlag = action.rank;
      round.phase = 'trumpf';
      round.turn = round.trumpfSeat;
      events.push({ seat: s, type: 'schlag', payload: { rank: action.rank, controller } });
      break;
    }
    case 'trumpf': {
      if (round.schoenere) throw new EngineError('Erst muss die Schönere beantwortet werden.');
      if (round.phase !== 'trumpf' || round.trumpfSeat !== s) throw new EngineError('Du sagst gerade keinen Trumpf an.');
      if (!round.hands[s].some((c) => c.suit === action.suit)) throw new EngineError('Die Trumpffarbe musst du selbst in der Hand haben.');
      round.trumpf = action.suit;
      round.phase = 'play';
      round.turn = round.current.leader;
      events.push({ seat: s, type: 'trumpf', payload: { suit: action.suit, controller } });
      const auto = automaticBid(state.scores, state.targetScore, state.options.gestrichenRule);
      if (auto) {
        round.lastBidTeam = auto.team;
        round.bids.push({ team: auto.team, seat: null, to: auto.to, auto: true, accepted: null });
        if (state.options.autoBidAnswer === 'first_turn') {
          // The gestrichen team's announcer answers on their first turn (the Trumpf announcer plays last in trick 1).
          const decider = teamOf(round.schlagSeat) === auto.team ? round.trumpfSeat : round.schlagSeat;
          round.deferredBid = { team: auto.team, seat: null, to: auto.to, auto: true, decider };
          events.push({ seat: null, type: 'auto_bid', payload: { team: auto.team, to: auto.to, decider } });
          events.push(...releaseDeferredBid(round));
        } else {
          round.pendingBid = { team: auto.team, seat: null, to: auto.to, auto: true };
          events.push({ seat: null, type: 'auto_bid', payload: { team: auto.team, to: auto.to } });
        }
      }
      break;
    }
    case 'bid': {
      const reason = bidBlockedReason(state, s);
      if (reason) throw new EngineError(reason);
      const to = round.stake + 1;
      round.pendingBid = { team, seat: s, to, auto: false };
      round.lastBidTeam = team;
      round.bids.push({ team, seat: s, to, auto: false, accepted: null });
      events.push({ seat: s, type: 'bid', payload: { to, controller } });
      break;
    }
    case 'hold': {
      const pending = round.pendingBid;
      if (round.phase !== 'play' || !pending || pending.team === team) throw new EngineError('Es gibt kein Gebot zu halten.');
      if (!mayAnswerBid(pending, s)) throw new EngineError('Das entscheidet euer Ansager.');
      round.stake = pending.to;
      round.pendingBid = null;
      round.bids[round.bids.length - 1].accepted = true;
      events.push({ seat: s, type: 'hold', payload: { stake: round.stake, controller } });
      break;
    }
    case 'fold': {
      const pending = round.pendingBid;
      if (round.phase !== 'play' || !pending || pending.team === team) throw new EngineError('Es gibt kein Gebot zum Ablehnen.');
      if (!mayAnswerBid(pending, s)) throw new EngineError('Das entscheidet euer Ansager.');
      round.bids[round.bids.length - 1].accepted = false;
      events.push({ seat: s, type: 'fold', payload: { pointsToBidder: round.stake, controller } });
      round.pendingBid = null;
      events.push(...finishRound(state, pending.team, round.stake, 'fold'));
      break;
    }
    case 'give_up': {
      if (round.phase !== 'play') throw new EngineError('Aufgeben geht erst nach der Ansage.');
      events.push({ seat: s, type: 'give_up', payload: { stake: round.stake, controller } });
      round.pendingBid = null;
      round.deferredBid = null;
      events.push(...finishRound(state, otherTeam(team), round.stake, 'give_up'));
      break;
    }
    case 'play': {
      if (round.phase !== 'play') throw new EngineError('Jetzt wird nicht gespielt.');
      if (round.pendingBid) throw new EngineError('Erst muss das Gebot beantwortet werden.');
      if (round.turn !== s) throw new EngineError('Du bist nicht dran.');
      const card = action.card;
      const handIndex = round.hands[s].findIndex((c) => sameCard(c, card));
      if (handIndex < 0) throw new EngineError('Diese Karte hast du nicht.');
      if (!legalCards(state, s).some((c) => sameCard(c, card))) {
        throw new EngineError('Trumpf ist angespielt – du musst Trumpf zugeben oder mit einem Schlag stechen.');
      }
      round.hands[s].splice(handIndex, 1);
      round.current.cards.push({ seat: s, card });
      events.push({ seat: s, type: 'play', payload: { card: cardId(card), trick: round.tricks.length, controller } });

      if (round.current.cards.length < 4) {
        round.turn = nextSeat(s);
        events.push(...releaseDeferredBid(round));
        break;
      }

      const winnerIndex = trickWinnerIndex(
        round.current.cards.map((c) => c.card),
        round.schlag!,
        round.trumpf!,
        weliTrump(state),
      );
      const winnerSeat = round.current.cards[winnerIndex].seat;
      round.current.winner = winnerSeat;
      round.tricks.push(round.current);
      round.tricksWon[teamOf(winnerSeat)] += 1;
      events.push({ seat: null, type: 'trick', payload: { index: round.tricks.length - 1, winner: winnerSeat } });

      if (round.tricksWon[teamOf(winnerSeat)] >= TRICKS_TO_WIN) {
        events.push(...finishRound(state, teamOf(winnerSeat), round.stake, 'tricks'));
      } else {
        round.current = { leader: winnerSeat, cards: [], winner: null };
        round.turn = winnerSeat;
        events.push(...releaseDeferredBid(round));
      }
      break;
    }
    default:
      throw new EngineError('Unbekannter Spielzug.');
  }

  state.version += 1;
  return { state, events };
}

/**
 * Accepted Schönere: both announcers throw their cards back, they are shuffled with the undealt stock,
 * and each gets 5 new ones. The partners keep their hands. Any announcement so far is void, so the
 * round starts again at the Schlag. Peeks are reset because the stock was reshuffled.
 */
function redealAnnouncers(state: MatchState): EngineEvent[] {
  const round = state.round;
  const announcers = [round.schlagSeat, round.trumpfSeat];
  const kept = round.hands.filter((_, seat) => !announcers.includes(seat as Seat)).flat();
  const pool = fullDeck().filter((card) => !kept.some((k) => sameCard(k, card)));
  const [deck, rng] = shuffle(pool, state.rng);
  state.rng = rng;
  announcers.forEach((seat, i) => {
    round.hands[seat] = deck.slice(i * 5, i * 5 + 5);
    round.initialHands[seat] = [...round.hands[seat]];
  });
  round.peeks = [[], [], [], []];
  round.schlag = null;
  round.trumpf = null;
  round.phase = 'schlag';
  round.turn = round.schlagSeat;
  round.redeals = (round.redeals ?? 0) + 1;
  return [
    {
      seat: null,
      type: 'redeal',
      payload: {
        round: round.number,
        hands: Object.fromEntries(announcers.map((seat) => [seat, round.hands[seat]])),
      },
    },
  ];
}

function finishRound(state: MatchState, winner: Team, points: number, reason: 'tricks' | 'fold' | 'give_up'): EngineEvent[] {
  const round = state.round;
  round.phase = 'done';
  round.deferredBid = null;
  round.result = { winner, points, reason };
  state.lastFinishedTrick = round.tricks[round.tricks.length - 1] ?? null;
  state.scores[winner] += points;
  state.history.push({
    number: round.number,
    dealer: round.dealer,
    schlagSeat: round.schlagSeat,
    trumpfSeat: round.trumpfSeat,
    schlag: round.schlag,
    trumpf: round.trumpf,
    winner,
    points,
    reason,
    tricksWon: { ...round.tricksWon },
    scoresAfter: { ...state.scores },
    lastBidTeam: round.lastBidTeam,
  });
  const events: EngineEvent[] = [
    {
      seat: null,
      type: 'round_end',
      payload: {
        round: round.number,
        winner,
        points,
        reason,
        schlag: round.schlag,
        trumpf: round.trumpf,
        stake: round.stake,
        tricksWon: round.tricksWon,
        scores: { ...state.scores },
      },
    },
  ];

  if (state.scores[winner] >= state.targetScore) {
    state.phase = 'game_over';
    state.winner = winner;
    events.push({ seat: null, type: 'game_end', payload: { winner, scores: { ...state.scores } } });
    return events;
  }

  events.push(...dealRound(state, nextSeat(round.dealer), round.number + 1));
  return events;
}

export function setSeatController(input: MatchState, seat: number, isBot: boolean, by: number | null = null): Outcome {
  const state = clone(input);
  if (!state.seats[seat]) throw new EngineError('Ungültiger Platz.');
  state.seats[seat].isBot = isBot;
  state.version += 1;
  return { state, events: [{ seat, type: isBot ? 'bot_takeover' : 'reclaim', payload: { by } }] };
}

/** Seats the game is currently waiting on (empty when over). */
export function waitingSeats(state: MatchState): Seat[] {
  if (state.phase !== 'playing') return [];
  const round = state.round;
  if (round.schoenere) return [round.schoenere.to];
  if (round.phase === 'schlag') return [round.schlagSeat];
  if (round.phase === 'trumpf') return [round.trumpfSeat];
  if (round.phase !== 'play') return [];
  if (round.pendingBid) return answeringSeats(round.pendingBid);
  return [round.turn];
}

/** Who must act next if it's a bot (null = waiting for a human or game over). */
export function nextBotActor(state: MatchState): Seat | null {
  if (state.phase !== 'playing') return null;
  const round = state.round;
  const isBot = (seat: number) => state.seats[seat]?.isBot;
  if (round.schoenere) return isBot(round.schoenere.to) ? round.schoenere.to : null;
  if (round.phase === 'schlag') return isBot(round.schlagSeat) ? round.schlagSeat : null;
  if (round.phase === 'trumpf') return isBot(round.trumpfSeat) ? round.trumpfSeat : null;
  if (round.phase !== 'play') return null;
  if (round.pendingBid) {
    const responders = answeringSeats(round.pendingBid);
    // A human partner gets to decide; bots answer only for all-bot teams.
    if (responders.every(isBot)) {
      // Prefer the announcer (the one who knows Schlag/Trumpf).
      return responders.find((seat) => knowsAnnouncement(state, seat)) ?? responders[0];
    }
    return null;
  }
  return isBot(round.turn) ? round.turn : null;
}
