import { describe, expect, it } from 'vitest';
import {
  advanceBots,
  applyAction,
  automaticBid,
  replayMatch,
  setSeatController,
  botAction,
  nextBotActor,
  buildGameRecords,
  candidateAnnouncements,
  cardPower,
  cardRole,
  EngineError,
  fullDeck,
  guterOf,
  legalCards,
  newMatchState,
  projectView,
  trickWinnerIndex,
} from './index.ts';
import type { Card, MatchState, Seat, SeatInfo } from './index.ts';

const c = (suit: Card['suit'], rank: Card['rank']): Card => ({ suit, rank });

function seats(bots: boolean[] = [false, true, true, true]): SeatInfo[] {
  return bots.map((isBot, i) => ({ name: `P${i}`, isBot, userId: isBot ? null : `user-${i}` }));
}

function fresh(seed = 42, botFlags?: boolean[]): MatchState {
  return newMatchState({ targetScore: 15, seats: seats(botFlags), seed, firstDealer: 0 }).state;
}

/** Put the match into play phase with fixed hands. Dealer 0 → Schlag seat 1, Trumpf seat 0. */
function withHands(hands: Card[][], schlag: Card['rank'], trumpf: Card['suit'], botFlags = [false, false, false, false]): MatchState {
  const state = fresh(1, botFlags);
  state.round.hands = hands.map((h) => [...h]);
  state.round.initialHands = hands.map((h) => [...h]);
  let next = applyAction(state, 1, { type: 'schlag', rank: schlag }).state;
  next = applyAction(next, 0, { type: 'trumpf', suit: trumpf }).state;
  return next;
}

describe('deck and ranking', () => {
  it('has 33 cards including the Weli', () => {
    const deck = fullDeck();
    expect(deck).toHaveLength(33);
    expect(deck.filter((card) => card.rank === '6')).toEqual([c('schellen', '6')]);
  });

  it('finds the Guter one rank above the Schlag, wrapping Ass → 7, none for the Weli', () => {
    expect(guterOf('O', 'herz')).toEqual(c('herz', 'K'));
    expect(guterOf('10', 'laub')).toEqual(c('laub', 'U'));
    expect(guterOf('A', 'eichel')).toEqual(c('eichel', '7'));
    expect(guterOf('6', 'herz')).toBeNull();
  });

  it('orders Guter > Rechter > Blinde > trumps > led suit', () => {
    // Schlag Ober, Trumpf Herz: Guter = Herz König, Rechter = Herz Ober.
    const cards = [c('laub', 'A'), c('eichel', 'O'), c('herz', '7'), c('herz', 'K')];
    expect(trickWinnerIndex(cards, 'O', 'herz')).toBe(3);
    expect(trickWinnerIndex([c('laub', 'A'), c('eichel', 'O'), c('herz', 'O')], 'O', 'herz')).toBe(2);
    expect(trickWinnerIndex([c('laub', 'A'), c('herz', 'A'), c('eichel', 'O')], 'O', 'herz')).toBe(2);
  });

  it('lets the first played Blinde win among equal Blinde', () => {
    expect(trickWinnerIndex([c('laub', 'O'), c('eichel', 'O'), c('schellen', 'O')], 'O', 'herz')).toBe(0);
  });

  it('only cards of the led suit or trump can win', () => {
    expect(trickWinnerIndex([c('laub', '7'), c('eichel', 'A'), c('laub', '9'), c('schellen', 'K')], 'U', 'herz')).toBe(2);
  });

  it('treats the Weli as lowest Schell, or as sole Schlag/Rechter when announced', () => {
    expect(cardRole(c('schellen', '6'), 'O', 'schellen')).toBe('trumpf');
    expect(cardPower(c('schellen', '6'), 0, 'schellen', 'O', 'schellen')).toBeLessThan(
      cardPower(c('schellen', '7'), 0, 'schellen', 'O', 'schellen'),
    );
    expect(cardRole(c('schellen', '6'), '6', 'herz')).toBe('rechter');
    expect(trickWinnerIndex([c('herz', 'A'), c('schellen', '6')], '6', 'herz')).toBe(1);
  });

  it('option "Weli = kleinster Trumpf": the Weli is the lowest trump in every suit', () => {
    expect(cardRole(c('schellen', '6'), 'O', 'herz')).toBe('plain');
    expect(cardRole(c('schellen', '6'), 'O', 'herz', true)).toBe('trumpf');
    // Beats any non-trump, loses to every other trump.
    expect(trickWinnerIndex([c('laub', 'A'), c('schellen', '6')], 'O', 'herz', true)).toBe(1);
    expect(trickWinnerIndex([c('laub', 'A'), c('schellen', '6')], 'O', 'herz')).toBe(0);
    expect(trickWinnerIndex([c('schellen', '6'), c('herz', '7')], 'O', 'herz', true)).toBe(1);
    // Led as a trump it is not a Schell lead: a Schell Ass does not follow it.
    expect(trickWinnerIndex([c('schellen', '6'), c('schellen', 'A')], 'O', 'herz', true)).toBe(0);
    // Announced as Schlag it stays the sole Schlag/Rechter.
    expect(cardRole(c('schellen', '6'), '6', 'herz', true)).toBe('rechter');
  });
});

describe('announcing', () => {
  it('requires holding the announced Schlag rank and Trumpf suit', () => {
    const state = fresh(3);
    const schlagHand = state.round.hands[1];
    const missing = (['6', '7', '8', '9', '10', 'U', 'O', 'K', 'A'] as const).find((r) => !schlagHand.some((x) => x.rank === r))!;
    expect(() => applyAction(state, 1, { type: 'schlag', rank: missing })).toThrow(EngineError);
    expect(() => applyAction(state, 0, { type: 'schlag', rank: schlagHand[0].rank })).toThrow(EngineError);
    const after = applyAction(state, 1, { type: 'schlag', rank: schlagHand[0].rank }).state;
    expect(after.round.phase).toBe('trumpf');
  });

  it('hides Schlag and Trumpf from the blind players but not from the announcers', () => {
    const state = withHands(
      [
        [c('herz', 'A'), c('herz', '7'), c('laub', '8'), c('laub', '9'), c('eichel', '7')],
        [c('herz', 'O'), c('laub', 'O'), c('laub', '7'), c('eichel', '8'), c('eichel', '9')],
        [c('herz', 'K'), c('laub', 'K'), c('laub', 'A'), c('eichel', 'A'), c('eichel', 'K')],
        [c('schellen', 'A'), c('schellen', 'K'), c('schellen', '7'), c('eichel', 'O'), c('eichel', 'U')],
      ],
      'O',
      'herz',
    );
    expect(projectView(state, 0).round.schlag).toBe('O');
    expect(projectView(state, 1).round.trumpf).toBe('herz');
    expect(projectView(state, 2).round.schlag).toBeNull();
    expect(projectView(state, 3).round.trumpf).toBeNull();
    // Views never leak other hands.
    const view = projectView(state, 2);
    expect(JSON.stringify(view)).not.toContain('"schellen","rank":"A"');
  });

  it('lets the blind partners pick up their cards only after the Ansage', () => {
    const state = fresh(5, [false, false, false, false]);
    // Dealer 0: announcers are 1 (Schlag) and 0 (Trumpf); 2 and 3 are blind.
    expect(projectView(state, 2).round).toMatchObject({ hand: [], handHidden: true });
    expect(projectView(state, 3).round.hand).toEqual([]);
    expect(projectView(state, 1).round.hand).toHaveLength(5);
    expect(projectView(state, 0).round.handHidden).toBe(false);
    let next = applyAction(state, 1, { type: 'schlag', rank: state.round.hands[1][0].rank }).state;
    expect(projectView(next, 2).round.hand).toEqual([]);
    next = applyAction(next, 0, { type: 'trumpf', suit: next.round.hands[0][0].suit }).state;
    expect(projectView(next, 2).round).toMatchObject({ handHidden: false });
    expect(projectView(next, 2).round.hand).toHaveLength(5);
  });

  it('shows everyone their cards at once in open play', () => {
    const state = newMatchState({ targetScore: 15, seats: seats(), seed: 5, firstDealer: 0, options: { blind: false } }).state;
    expect(projectView(state, 2).round.hand).toHaveLength(5);
  });
});

describe('Schönere', () => {
  const humans = [false, false, false, false];

  it('lets the Schlag announcer ask once; the Trumpf announcer decides', () => {
    const state = fresh(7, humans); // dealer 0 → Schlag seat 1, Trumpf seat 0
    expect(projectView(state, 1).legal.canSchoenere).toBe(true);
    expect(projectView(state, 0).legal.canSchoenere).toBe(false); // not their turn to announce yet
    expect(projectView(state, 2).legal.canSchoenere).toBe(false);
    const asked = applyAction(state, 1, { type: 'schoenere' }).state;
    expect(projectView(asked, 0).legal.canAnswerSchoenere).toBe(true);
    expect(projectView(asked, 1).legal.schlagOptions).toEqual([]);
    expect(() => applyAction(asked, 1, { type: 'schlag', rank: asked.round.hands[1][0].rank })).toThrow(EngineError);
    expect(() => applyAction(asked, 2, { type: 'schoenere_accept' })).toThrow(EngineError);
    const declined = applyAction(asked, 0, { type: 'schoenere_decline' }).state;
    expect(declined.round.hands).toEqual(state.round.hands);
    expect(projectView(declined, 1).legal.canSchoenere).toBe(false); // only once per round
    expect(projectView(declined, 1).legal.schlagOptions.length).toBeGreaterThan(0);
  });

  it('accepted: only the announcers get 5 new cards, no duplicates, announcement restarts', () => {
    let state = fresh(11, humans);
    state = applyAction(state, 1, { type: 'schlag', rank: state.round.hands[1][0].rank }).state;
    // The Trumpf announcer asks after hearing the Schlag.
    expect(projectView(state, 0).legal.canSchoenere).toBe(true);
    const asked = applyAction(state, 0, { type: 'schoenere' }).state;
    const { state: after, events } = applyAction(asked, 1, { type: 'schoenere_accept' });
    expect(events.map((e) => e.type)).toEqual(['schoenere_accept', 'redeal']);
    expect(after.round.phase).toBe('schlag');
    expect(after.round.schlag).toBeNull();
    expect(after.round.redeals).toBe(1);
    expect(after.round.hands[2]).toEqual(state.round.hands[2]);
    expect(after.round.hands[3]).toEqual(state.round.hands[3]);
    expect(after.round.hands[0]).not.toEqual(state.round.hands[0]);
    const all = after.round.hands.flat().map((card) => `${card.suit}${card.rank}`);
    expect(new Set(all).size).toBe(20);
    expect(after.round.peeks.flat()).toEqual([]);
    // The Schlag announcer may still ask once; the Trumpf announcer already did.
    expect(projectView(after, 1).legal.canSchoenere).toBe(true);
  });

  it('bots answer and ask, and games with Schönere replay exactly', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const start = newMatchState({ targetScore: 11, seats: seats([true, true, true, true]), seed, firstDealer: seed % 4 });
      const end = advanceBots(start.state);
      expect(end.state.phase).toBe('game_over');
      const log = [...start.events, ...end.events];
      const replayed = replayMatch(log);
      expect(replayed.scores).toEqual(end.state.scores);
      expect(replayed.history).toEqual(end.state.history);
    }
  });
});

describe('trumpfzwang', () => {
  const hands: Card[][] = [
    // seat 0 (Trumpf announcer): one plain trump, other suits
    [c('herz', '7'), c('laub', '8'), c('laub', '9'), c('eichel', '7'), c('eichel', '8')],
    // seat 1 (Schlag announcer, leads): leads trump
    [c('herz', 'A'), c('laub', 'O'), c('laub', '7'), c('eichel', '9'), c('eichel', '10')],
    // seat 2 (blind): holds a trump but is never forced
    [c('herz', '9'), c('laub', 'K'), c('laub', 'A'), c('eichel', 'A'), c('eichel', 'K')],
    // seat 3 (blind)
    [c('schellen', 'A'), c('schellen', 'K'), c('schellen', '7'), c('eichel', 'O'), c('eichel', 'U')],
  ];

  it('forces announcers to follow a trump lead, never the blind players', () => {
    let state = withHands(hands, 'O', 'herz');
    state = applyAction(state, 1, { type: 'play', card: c('herz', 'A') }).state;
    // seat 2 is blind: anything goes
    expect(legalCards(state, 2)).toHaveLength(5);
    state = applyAction(state, 2, { type: 'play', card: c('laub', 'A') }).state;
    state = applyAction(state, 3, { type: 'play', card: c('schellen', '7') }).state;
    // seat 0 is the Trumpf announcer: must play Herz 7 (only trump/Schlag card)
    expect(legalCards(state, 0)).toEqual([c('herz', '7')]);
    expect(() => applyAction(state, 0, { type: 'play', card: c('laub', '8') })).toThrow(/Trumpf/);
  });

  it('accepts a Blinde (Schlag) to satisfy Trumpfzwang and never forces out Rechter/Guter', () => {
    const custom: Card[][] = [
      [c('herz', 'O'), c('herz', 'K'), c('laub', '9'), c('eichel', '7'), c('eichel', '8')], // Rechter + Guter only
      [c('herz', 'A'), c('laub', 'O'), c('laub', '7'), c('eichel', '9'), c('eichel', '10')],
      hands[2],
      hands[3],
    ];
    let state = withHands(custom, 'O', 'herz');
    state = applyAction(state, 1, { type: 'play', card: c('herz', 'A') }).state;
    state = applyAction(state, 2, { type: 'play', card: c('laub', 'A') }).state;
    state = applyAction(state, 3, { type: 'play', card: c('schellen', '7') }).state;
    expect(legalCards(state, 0)).toHaveLength(5);
  });

  it('does not force a Blinde when the announcer holds no plain trump', () => {
    const custom: Card[][] = [
      [c('eichel', 'O'), c('herz', 'K'), c('laub', '9'), c('eichel', '7'), c('eichel', '8')], // Blinde + Guter, no plain trump
      [c('herz', 'A'), c('laub', 'O'), c('laub', '7'), c('eichel', '9'), c('eichel', '10')],
      hands[2],
      hands[3],
    ];
    let state = withHands(custom, 'O', 'herz');
    state = applyAction(state, 1, { type: 'play', card: c('herz', 'A') }).state;
    state = applyAction(state, 2, { type: 'play', card: c('laub', 'A') }).state;
    state = applyAction(state, 3, { type: 'play', card: c('schellen', '7') }).state;
    expect(legalCards(state, 0)).toHaveLength(5);
  });

  it('with a plain trump in hand allows trump, Blinde, Rechter or Guter – but no plain card', () => {
    const custom: Card[][] = [
      [c('herz', '8'), c('eichel', 'O'), c('herz', 'K'), c('laub', '9'), c('eichel', '7')],
      [c('herz', 'A'), c('laub', 'O'), c('laub', '7'), c('eichel', '9'), c('eichel', '10')],
      hands[2],
      hands[3],
    ];
    let state = withHands(custom, 'O', 'herz');
    state = applyAction(state, 1, { type: 'play', card: c('herz', 'A') }).state;
    state = applyAction(state, 2, { type: 'play', card: c('laub', 'A') }).state;
    state = applyAction(state, 3, { type: 'play', card: c('schellen', '7') }).state;
    expect(legalCards(state, 0)).toEqual([c('herz', '8'), c('eichel', 'O'), c('herz', 'K')]);
  });

  it('applies to everyone in open play', () => {
    let state = withHands(hands, 'O', 'herz');
    state.options.blind = false;
    state = applyAction(state, 1, { type: 'play', card: c('herz', 'A') }).state;
    expect(legalCards(state, 2)).toEqual([c('herz', '9')]);
  });
});

describe('bidding', () => {
  const hands: Card[][] = [
    [c('herz', '7'), c('laub', '8'), c('laub', '9'), c('eichel', '7'), c('eichel', '8')],
    [c('herz', 'A'), c('laub', 'O'), c('laub', '7'), c('eichel', '9'), c('eichel', '10')],
    [c('herz', '9'), c('laub', 'K'), c('laub', 'A'), c('eichel', 'A'), c('eichel', 'K')],
    [c('schellen', 'A'), c('schellen', 'K'), c('schellen', '7'), c('eichel', 'O'), c('eichel', 'U')],
  ];

  it('raises by one, alternates teams, and folding pays the pre-raise stake', () => {
    let state = withHands(hands, 'O', 'herz');
    state = applyAction(state, 2, { type: 'bid' }).state; // team A bids 3 (not on turn – allowed)
    expect(state.round.pendingBid).toMatchObject({ team: 'A', to: 3 });
    expect(() => applyAction(state, 0, { type: 'bid' })).toThrow(EngineError);
    expect(() => applyAction(state, 1, { type: 'play', card: c('herz', 'A') })).toThrow(/Gebot/);
    state = applyAction(state, 3, { type: 'hold' }).state;
    expect(state.round.stake).toBe(3);
    expect(() => applyAction(state, 0, { type: 'bid' })).toThrow(/zuletzt/);
    state = applyAction(state, 1, { type: 'bid' }).state; // team B raises to 4
    state = applyAction(state, 0, { type: 'fold' }).state;
    expect(state.scores).toEqual({ A: 0, B: 3 });
    expect(state.round.number).toBe(2);
    expect(state.history[0]).toMatchObject({ winner: 'B', points: 3, reason: 'fold' });
  });

  it('forbids gestrichen teams from bidding', () => {
    let state = withHands(hands, 'O', 'herz');
    state.scores = { A: 13, B: 12 };
    expect(() => applyAction(state, 0, { type: 'bid' })).toThrow(/gestrichen/);
    state = applyAction(state, 1, { type: 'bid' }).state;
    expect(state.round.pendingBid?.to).toBe(3);
  });

  it('implements the house gestrichen rule (auto Drei at target−2, auto Vier at target−1)', () => {
    expect(automaticBid({ A: 13, B: 10 }, 15, 'house')).toEqual({ team: 'B', to: 3 });
    expect(automaticBid({ A: 13, B: 11 }, 15, 'house')).toBeNull();
    expect(automaticBid({ A: 14, B: 10 }, 15, 'house')).toEqual({ team: 'B', to: 4 });
    expect(automaticBid({ A: 14, B: 11 }, 15, 'house')).toBeNull();
    expect(automaticBid({ A: 9, B: 16 }, 18, 'house')).toEqual({ team: 'A', to: 3 });
  });

  it('implements the watten.org automatic Vier', () => {
    expect(automaticBid({ A: 13, B: 9 }, 15, 'vier')).toEqual({ team: 'B', to: 4 });
    expect(automaticBid({ A: 14, B: 11 }, 15, 'vier')).toBeNull();
    expect(automaticBid({ A: 17, B: 15 }, 18, 'vier')).toBeNull();
    expect(automaticBid({ A: 16, B: 12 }, 18, 'vier')).toEqual({ team: 'B', to: 4 });
  });

  it('older tables: the automatic bid is answered right after the announcement; refusing gives 2', () => {
    const state = fresh(9, [false, false, false, false]);
    state.options.autoBidAnswer = undefined;
    state.scores = { A: 13, B: 9 };
    const schlag = state.round.hands[1][0].rank;
    let next = applyAction(state, 1, { type: 'schlag', rank: schlag }).state;
    next = applyAction(next, 0, { type: 'trumpf', suit: next.round.hands[0][0].suit }).state;
    expect(next.round.pendingBid).toMatchObject({ team: 'B', to: 3, auto: true });
    next = applyAction(next, 2, { type: 'fold' }).state;
    expect(next.scores).toEqual({ A: 13, B: 11 });
  });

  /** Dealer 0 announces Trumpf (team A), seat 1 announces Schlag and leads (team B). */
  function announced(scores: { A: number; B: number }): MatchState {
    const state = fresh(9, [false, false, false, false]);
    state.scores = scores;
    let next = applyAction(state, 1, { type: 'schlag', rank: state.round.hands[1][0].rank }).state;
    next = applyAction(next, 0, { type: 'trumpf', suit: next.round.hands[0][0].suit }).state;
    return next;
  }

  const playFirstLegal = (state: MatchState, seat: Seat) => applyAction(state, seat, { type: 'play', card: legalCards(state, seat)[0] }).state;

  it('gestrichen Trumpf announcer answers the automatic bid on their first turn, after three cards', () => {
    let state = announced({ A: 13, B: 9 });
    expect(state.round.pendingBid).toBeNull();
    expect(state.round.deferredBid).toMatchObject({ team: 'B', to: 3, auto: true, decider: 0 });
    expect(projectView(state, 2).round.deferredBid).toMatchObject({ decider: 0 });
    // Nobody can bid on top of it meanwhile.
    expect(() => applyAction(state, 1, { type: 'bid' })).toThrow(EngineError);
    state = playFirstLegal(state, 1);
    state = playFirstLegal(state, 2);
    expect(state.round.pendingBid).toBeNull();
    state = playFirstLegal(state, 3);
    // Seat 0 is on turn now: the decision is due, and only seat 0 may make it.
    expect(state.round.pendingBid).toMatchObject({ team: 'B', to: 3, decider: 0 });
    expect(projectView(state, 0).legal.canRespond).toBe(true);
    expect(projectView(state, 2).legal.canRespond).toBe(false);
    expect(() => applyAction(state, 2, { type: 'hold' })).toThrow(/Ansager/);
    expect(() => playFirstLegal(state, 0)).toThrow(/Gebot/);
    const held = applyAction(state, 0, { type: 'hold' }).state;
    expect(held.round.stake).toBe(3);
    expect(held.round.current.cards).toHaveLength(3);
    const folded = applyAction(state, 0, { type: 'fold' }).state;
    expect(folded.scores).toEqual({ A: 13, B: 11 });
  });

  it('gestrichen Schlag announcer decides before leading', () => {
    const state = announced({ A: 9, B: 13 });
    expect(state.round.deferredBid).toBeNull();
    expect(state.round.pendingBid).toMatchObject({ team: 'A', to: 3, decider: 1 });
    expect(nextBotActor(state)).toBeNull();
    expect(() => applyAction(state, 3, { type: 'fold' })).toThrow(/Ansager/);
  });

  it('a bot announcer answers the deferred bid on its first turn', () => {
    const state = fresh(9, [true, true, true, true]);
    state.scores = { A: 13, B: 9 };
    const { events } = advanceBots(state);
    const types = events.map((e) => `${e.type}:${e.seat ?? '-'}`);
    const due = types.indexOf('auto_bid_due:-');
    expect(types.slice(0, due)).toEqual(['schlag:1', 'trumpf:0', 'auto_bid:-', 'play:1', 'play:2', 'play:3']);
    expect(['hold:0', 'fold:0']).toContain(types[due + 1]);
  });
});

describe('full games with bots', () => {
  function playOut(seed: number, options?: { blind?: boolean; gestrichenRule?: 'house' | 'vier' }) {
    const created = newMatchState({ targetScore: 15, seats: seats([true, true, true, true]), seed, firstDealer: seed % 4, options });
    return advanceBots(created.state);
  }

  it('always terminates with a valid winner and consistent scores', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const { state, events } = playOut(seed, { blind: seed % 2 === 0, gestrichenRule: seed % 3 === 0 ? 'vier' : 'house' });
      expect(state.phase).toBe('game_over');
      expect(state.winner).not.toBeNull();
      expect(state.scores[state.winner!]).toBeGreaterThanOrEqual(15);
      const total = state.history.reduce((sum, r) => sum + r.points, 0);
      expect(total).toBe(state.scores.A + state.scores.B);
      // every trick round has exactly 3 tricks for the winner
      for (const round of state.history.filter((r) => r.reason === 'tricks')) {
        expect(round.tricksWon[round.winner]).toBe(3);
      }
      expect(events.filter((e) => e.type === 'game_end')).toHaveLength(1);
    }
  });

  it('never deals duplicate cards and conserves cards per round', () => {
    const state = fresh(77);
    const dealt = state.round.hands.flat();
    expect(new Set(dealt.map((x) => `${x.suit}${x.rank}`)).size).toBe(20);
    expect(state.round.hands.every((h) => h.length === 5)).toBe(true);
  });

  it('is deterministic for a given seed', () => {
    expect(playOut(5).state.history).toEqual(playOut(5).state.history);
  });

  it('stops for humans and lets them continue', () => {
    let state = fresh(11, [false, true, true, true]);
    state = advanceBots(state).state;
    // Seat 0 is human; the engine must be waiting on them for something.
    for (let guard = 0; guard < 500 && state.phase === 'playing'; guard++) {
      const view = projectView(state, 0);
      const legal = view.legal;
      let action;
      if (legal.schlagOptions.length) action = { type: 'schlag' as const, rank: legal.schlagOptions[0] };
      else if (legal.trumpfOptions.length) action = { type: 'trumpf' as const, suit: legal.trumpfOptions[0] };
      else if (legal.canRespond) action = { type: 'hold' as const };
      else if (legal.cards.length) action = { type: 'play' as const, card: legal.cards[0] };
      else throw new Error(`Human has nothing to do: ${JSON.stringify(view.round)}`);
      state = advanceBots(applyAction(state, 0, action).state).state;
    }
    expect(state.phase).toBe('game_over');
  });

  it('bot inference keeps the true Schlag/Trumpf among its candidates', () => {
    let checks = 0;
    let narrowed = 0;
    for (let seed = 1; seed <= 40; seed++) {
      let state = newMatchState({ targetScore: 15, seats: seats([true, true, true, true]), seed, firstDealer: 0 }).state;
      // play until a few tricks into round 1
      for (let i = 0; i < 40; i++) {
        const outcome = advanceBotsOneStep(state);
        if (!outcome || outcome.round.number !== 1) break;
        state = outcome;
        if (state.round.tricks.length >= 1) {
          const blindSeat = ([0, 1, 2, 3] as Seat[]).find((s) => s !== state.round.schlagSeat && s !== state.round.trumpfSeat)!;
          const candidates = candidateAnnouncements(state, blindSeat);
          expect(candidates).toContainEqual(expect.objectContaining({ schlag: state.round.schlag, trumpf: state.round.trumpf }));
          checks += 1;
          if (candidates.length < 36) narrowed += 1;
        }
      }
    }
    expect(checks).toBeGreaterThan(100);
    expect(narrowed).toBeGreaterThan(checks / 2);
  });
});

function advanceBotsOneStep(state: MatchState): MatchState | null {
  const seat = nextBotActor(state);
  if (seat === null) return null;
  return applyAction(state, seat, botAction(state, seat)).state;
}

describe('game records', () => {
  it('creates one record per human from their perspective', () => {
    const created = newMatchState({
      targetScore: 11,
      seats: [
        { name: 'Anna', isBot: true, userId: 'u-anna' },
        { name: 'Bot1', isBot: true, userId: null },
        { name: 'Ben', isBot: true, userId: 'u-ben' },
        { name: 'Cleo', isBot: true, userId: 'u-cleo' },
      ],
      seed: 21,
      firstDealer: 0,
    });
    const { state } = advanceBots(created.state);
    const records = buildGameRecords(state, '00000000-0000-4000-8000-000000000001');
    expect(records.map((r) => r.userId)).toEqual(['u-anna', 'u-ben', 'u-cleo']);
    const anna = records[0];
    const cleo = records[2];
    expect(anna.teamAPlayers).toEqual(['Anna', 'Ben']);
    expect(cleo.teamAPlayers).toEqual(['Cleo', 'Bot1']);
    expect(anna.winnerTeam).not.toBe(cleo.winnerTeam);
    expect(anna.finalTotals.A).toBe(cleo.finalTotals.B);
    expect(anna.rounds.reduce((s, r) => s + (r.team === 'A' ? r.pointsAwarded : 0), 0)).toBe(anna.finalTotals.A);
    // first round: dealer 0 → Trumpf = seat 0, Schlag = seat 1
    expect(anna.firstRoundTrumpfSeat).toBe('A1');
    expect(anna.firstRoundSchlagSeat).toBe('B1');
    expect(cleo.firstRoundSchlagSeat).toBe('A2');
    expect(anna.gameId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(buildGameRecords(state, '00000000-0000-4000-8000-000000000001')[0].gameId).toBe(anna.gameId);
  });
});

describe('replay from event log', () => {
  it('replays logs from before the new options with the legacy rules', () => {
    const state = replayMatch([
      { type: 'match_start', payload: { targetScore: 15, options: { blind: true, gestrichenRule: 'house' }, seed: 1, firstDealer: 0, seats: seats() } },
    ]);
    expect(state.options).toMatchObject({ weli: 'schell', autoBidAnswer: 'ansage' });
    const current = newMatchState({ targetScore: 15, seats: seats(), seed: 1, firstDealer: 0 });
    expect(current.events[0].payload).toMatchObject({ options: { weli: 'schell', autoBidAnswer: 'first_turn' } });
  });

  it('reproduces finished games exactly, including mid-game bot takeovers', () => {
    for (let seed = 100; seed < 130; seed++) {
      const created = newMatchState({ targetScore: 15, seats: seats([true, true, true, true]), seed, firstDealer: seed % 4 });
      let state = created.state;
      const events = [...created.events];
      // hand seat 2 to a bot (a no-op flag flip here, but it must appear in the log and replay)
      const takeover = setSeatController(state, 2, true);
      state = takeover.state;
      events.push(...takeover.events);
      const rest = advanceBots(state);
      events.push(...rest.events);
      const replayed = replayMatch(events.map((e) => ({ ...e })));
      expect(replayed.scores).toEqual(rest.state.scores);
      expect(replayed.history).toEqual(rest.state.history);
      expect(replayed.version).toBe(rest.state.version);
    }
  });

  it('plays and replays full games with the Weli as lowest trump', () => {
    for (let seed = 200; seed < 230; seed++) {
      const created = newMatchState({ targetScore: 15, seats: seats([true, true, true, true]), seed, firstDealer: seed % 4, options: { weli: 'trumpf' } });
      const rest = advanceBots(created.state);
      expect(rest.state.phase).toBe('game_over');
      const replayed = replayMatch([...created.events, ...rest.events].map((e) => ({ ...e })));
      expect(replayed.history).toEqual(rest.state.history);
      expect(replayed.options.weli).toBe('trumpf');
    }
  });
});
