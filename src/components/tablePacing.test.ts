import { describe, expect, it } from 'vitest';
import { advanceBots, applyAction, newMatchState, projectView } from '../engine/index.ts';
import type { MatchState } from '../engine/index.ts';
import { diffViews } from './tablePacing';

function table(seed: number): MatchState {
  const seats = [0, 1, 2, 3].map((i) => ({ name: `P${i}`, isBot: i !== 0, userId: i === 0 ? 'me' : null }));
  return advanceBots(newMatchState({ targetScore: 11, seats, seed, firstDealer: 1 }).state).state;
}

/** Let the human (seat 0) make any legal move, then the bots answer – like one server request. */
function humanMove(state: MatchState): MatchState {
  const legal = projectView(state, 0).legal;
  const action = legal.canAnswerSchoenere
    ? ({ type: 'schoenere_decline' } as const)
    : legal.schlagOptions.length
      ? ({ type: 'schlag', rank: legal.schlagOptions[0] } as const)
      : legal.trumpfOptions.length
        ? ({ type: 'trumpf', suit: legal.trumpfOptions[0] } as const)
        : legal.canRespond
          ? ({ type: 'hold' } as const)
          : ({ type: 'play', card: legal.cards[0] } as const);
  return advanceBots(applyAction(state, 0, action).state).state;
}

describe('table pacing', () => {
  it('replays every card one by one, pauses on tricks and stops at round ends', () => {
    for (let seed = 1; seed <= 15; seed++) {
      let state = table(seed);
      for (let step = 0; step < 60 && state.phase === 'playing'; step++) {
        const before = projectView(state, 0);
        state = humanMove(state);
        const after = projectView(state, 0);
        const steps = diffViews(before, after);

        const finished = after.history.length - before.history.length;
        expect(steps.filter((s) => s.kind === 'round')).toHaveLength(finished);

        // Each card step adds exactly one card to what is on the felt.
        let shown = before.round.current.cards.length;
        for (const s of steps) {
          if (s.kind === 'card') {
            expect(s.cards.length).toBe(shown + 1);
            shown = s.cards.length;
          } else if (s.kind === 'trick') {
            expect(s.cards).toHaveLength(4);
            expect(s.cards.map((c) => c.seat)).toContain(s.winner);
            shown = 0;
          } else if (s.kind === 'round') {
            shown = 0;
          }
        }
        // After replaying, the felt matches the live trick (unless a new round started under the overlay).
        if (finished === 0) expect(shown).toBe(after.round.current.cards.length);
      }
    }
  });

  it('shows my own card first, before the bots answer', () => {
    let state = table(3);
    for (let i = 0; i < 40; i++) {
      const before = projectView(state, 0);
      const playing = before.legal.cards.length > 0;
      state = humanMove(state);
      if (playing) {
        const first = diffViews(before, projectView(state, 0)).find((s) => s.kind === 'card');
        expect(first && first.kind === 'card' && first.mine).toBe(true);
        return;
      }
    }
    throw new Error('never got to play a card');
  });

  it('deals the next round after a round end and numbers the bid calls', () => {
    let sawDeal = false;
    let sawBid = false;
    for (let seed = 1; seed <= 15; seed++) {
      let state = table(seed);
      for (let step = 0; step < 60 && state.phase === 'playing'; step++) {
        const before = projectView(state, 0);
        state = humanMove(state);
        const after = projectView(state, 0);
        const steps = diffViews(before, after);
        const roundAt = steps.findIndex((s) => s.kind === 'round');
        if (roundAt >= 0 && after.gamePhase === 'playing' && after.history.length > before.history.length) {
          const deal = steps.findIndex((s) => s.kind === 'deal');
          expect(deal).toBeGreaterThan(roundAt);
          sawDeal = true;
        }
        const bidCalls = steps.filter((s) => s.kind === 'say' && s.bids != null);
        if (before.round.number !== after.round.number) continue;
        bidCalls.forEach((s, i) => {
          if (s.kind !== 'say') return;
          expect(s.bids).toBeGreaterThan(before.round.bids?.length ?? 0);
          if (i > 0) expect(s.bids).toBeGreaterThan((bidCalls[i - 1] as { bids: number }).bids);
          sawBid = true;
        });
      }
    }
    expect(sawDeal).toBe(true);
    expect(sawBid).toBe(true);
  });
});
