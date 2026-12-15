import { beforeEach, describe, expect, it } from 'vitest';
import { handleRequest } from '../../supabase/functions/match/handler.ts';
import type { Action, MatchState, PlayerView } from '../engine/types.ts';
import { FakeDb } from './fakeDb';

const ANNA = 'user-anna';
const BENI = 'user-beni';
const CARL = 'user-carl';

let db: FakeDb;

async function call(userId: string, body: Record<string, unknown>) {
  return handleRequest(db, userId, body) as Promise<{ status: number; body: Record<string, unknown> }>;
}

function viewOf(matchId: string, userId: string): PlayerView | null {
  const row = db.rows('match_views').find((r) => r.match_id === matchId && r.user_id === userId);
  return (row?.view as PlayerView) ?? null;
}

function chooseAction(view: PlayerView, step: number): Action | null {
  const legal = view.legal;
  if (legal.canAnswerSchoenere) return { type: step % 2 === 0 ? 'schoenere_accept' : 'schoenere_decline' };
  if (legal.canSchoenere && step % 7 === 0) return { type: 'schoenere' };
  if (legal.schlagOptions.length) return { type: 'schlag', rank: legal.schlagOptions[0] };
  if (legal.trumpfOptions.length) return { type: 'trumpf', suit: legal.trumpfOptions[0] };
  if (legal.canRespond) return { type: step % 3 === 0 ? 'fold' : 'hold' };
  if (legal.cards.length) {
    if (legal.canBid && step % 11 === 0) return { type: 'bid' };
    return { type: 'play', card: legal.cards[0] };
  }
  return null;
}

beforeEach(() => {
  db = new FakeDb();
  db.rows('profiles').push(
    { user_id: ANNA, username: 'Anna' },
    { user_id: BENI, username: 'Beni' },
    { user_id: CARL, username: 'Carl' },
  );
});

describe('match handler (in-memory DB)', () => {
  async function setupTable() {
    const created = await call(ANNA, { op: 'create', targetScore: 11, options: { blind: true, gestrichenRule: 'house' } });
    expect(created.status).toBe(200);
    const { matchId, code } = created.body as { matchId: string; code: string };
    expect(code).toMatch(/^[A-Z2-9]{5}$/);

    const joined = await call(BENI, { op: 'join', code: code.toLowerCase() });
    expect(joined.status).toBe(200);
    expect(db.rows('match_seats').find((s) => s.user_id === BENI)?.seat).toBe(1);
    expect((await call(BENI, { op: 'move', matchId, seat: 2 })).status).toBe(200);
    expect((await call(BENI, { op: 'add_bot', matchId, seat: 1 })).status).toBe(403);
    expect((await call(ANNA, { op: 'add_bot', matchId, seat: 1 })).status).toBe(200);
    expect((await call(BENI, { op: 'start', matchId })).status).toBe(403);
    expect((await call(ANNA, { op: 'start', matchId })).status).toBe(409); // only 3 seats
    expect((await call(ANNA, { op: 'add_bot', matchId, seat: 3 })).status).toBe(200);
    // A late friend replaces a bot in the lobby…
    expect((await call(CARL, { op: 'join', code })).status).toBe(200);
    expect(db.rows('match_seats').find((s) => s.match_id === matchId && s.seat === 1)?.user_id).toBe(CARL);
    // …and the host can put the bot back.
    expect((await call(ANNA, { op: 'remove_seat', matchId, seat: 1 })).status).toBe(200);
    expect((await call(ANNA, { op: 'add_bot', matchId, seat: 1 })).status).toBe(200);
    return { matchId, code };
  }

  it('runs a full game between two humans and two bots, then records it for both', async () => {
    const { matchId } = await setupTable();
    const started = await call(ANNA, { op: 'start', matchId });
    expect(started.status).toBe(200);
    expect((await call(ANNA, { op: 'start', matchId })).status).toBe(409);

    // Views are private and never contain other hands.
    const anna0 = viewOf(matchId, ANNA)!;
    const beni0 = viewOf(matchId, BENI)!;
    expect(anna0.mySeat).toBe(0);
    expect(beni0.mySeat).toBe(2);
    // Blind table: of the two partners exactly one announces; the other picks up only after the Ansage.
    const [announcer, blindOne] = anna0.round.handHidden ? [beni0, anna0] : [anna0, beni0];
    expect(announcer.round.hand).toHaveLength(5);
    expect(blindOne.round.handHidden).toBe(true);
    expect(blindOne.round.hand).toHaveLength(0);
    expect(JSON.stringify(anna0)).not.toContain('"hands"');
    expect(JSON.stringify(beni0)).not.toContain('"hands"');

    // Stale versions are rejected.
    const stale = await call(ANNA, { op: 'act', matchId, version: 0, action: { type: 'bid' } });
    expect(stale.status).toBe(422);
    // Carl isn't seated.
    expect((await call(CARL, { op: 'act', matchId, action: { type: 'bid' } })).status).toBe(422);

    let step = 0;
    for (; step < 2000; step++) {
      const match = db.rows('matches').find((m) => m.id === matchId)!;
      if (match.status === 'finished') break;
      let acted = false;
      for (const user of [ANNA, BENI]) {
        const view = viewOf(matchId, user)!;
        const action = chooseAction(view, step);
        if (!action) continue;
        const result = await call(user, { op: 'act', matchId, version: view.version, action });
        expect(result.status, JSON.stringify(result.body)).toBe(200);
        acted = true;
        break;
      }
      expect(acted, `nobody could act at step ${step}`).toBe(true);
    }

    const match = db.rows('matches').find((m) => m.id === matchId)!;
    expect(match.status).toBe('finished');
    const state = db.rows('match_states').find((s) => s.match_id === matchId)!.state as MatchState;
    expect(state.phase).toBe('game_over');
    expect(match.score_a).toBe(state.scores.A);

    // Events are a contiguous log starting at 1.
    const seqs = db.rows('match_events').filter((e) => e.match_id === matchId).map((e) => e.seq as number);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    expect(db.rows('match_events').some((e) => e.type === 'deal')).toBe(true);
    expect(db.rows('match_events').filter((e) => e.type === 'game_end')).toHaveLength(1);

    // Both humans got a Wattblock-compatible game with their team as "A".
    const games = db.rows('games').filter((g) => g.match_id === matchId);
    expect(games.map((g) => g.user_id).sort()).toEqual([ANNA, BENI].sort());
    const annaGame = games.find((g) => g.user_id === ANNA)!;
    const beniGame = games.find((g) => g.user_id === BENI)!;
    expect(annaGame.source).toBe('online');
    expect(annaGame.winner_team).toBe(beniGame.winner_team); // same team
    expect(annaGame.team_a_players).toEqual(['Anna', 'Beni']);
    const rounds = db.rows('rounds').filter((r) => r.game_id === annaGame.id);
    expect(rounds).toHaveLength(state.history.length);
    const pointsA = rounds.filter((r) => r.winner_team === 'A').reduce((s, r) => s + (r.points_awarded as number), 0);
    expect(pointsA).toBe(annaGame.final_total_a);

    // Acting after the end fails; rematch gives a new lobby with the same seating, idempotently.
    expect((await call(ANNA, { op: 'act', matchId, action: { type: 'bid' } })).status).toBe(409);
    const rematch = await call(BENI, { op: 'rematch', matchId });
    expect(rematch.status).toBe(200);
    const again = await call(ANNA, { op: 'rematch', matchId });
    expect(again.body.code).toBe(rematch.body.code);
    const newMatch = db.rows('matches').find((m) => m.code === rematch.body.code)!;
    const newSeats = db.rows('match_seats').filter((s) => s.match_id === newMatch.id);
    expect(newSeats).toHaveLength(4);
    expect(newSeats.find((s) => s.user_id === BENI)?.seat).toBe(2);
  });

  it('only allows taking over someone else after they held up the table, and lets them reclaim', async () => {
    const { matchId } = await setupTable();
    await call(ANNA, { op: 'start', matchId });
    expect((await call(CARL, { op: 'bot_takeover', matchId, seat: 2 })).status).toBe(422);
    // Not as a tactic: Beni was active just now.
    const early = await call(ANNA, { op: 'bot_takeover', matchId, seat: 2 });
    expect(early.status).toBe(422);
    // Make the table wait on Beni for a while.
    for (let step = 0; step < 50; step++) {
      const view = viewOf(matchId, ANNA)!;
      const state = db.rows('match_states')[0].state as MatchState;
      const waitingOnBeni = viewOf(matchId, BENI)!.legal.cards.length > 0 || viewOf(matchId, BENI)!.legal.schlagOptions.length > 0 || viewOf(matchId, BENI)!.legal.trumpfOptions.length > 0;
      if (waitingOnBeni && !state.round.pendingBid) break;
      const action = chooseAction(view, 1) ?? chooseAction(viewOf(matchId, BENI)!, 1)!;
      const actor = chooseAction(view, 1) ? ANNA : BENI;
      await call(actor, { op: 'act', matchId, version: viewOf(matchId, actor)!.version, action });
    }
    db.rows('match_states')[0].updated_at = new Date(Date.now() - 60_000).toISOString();
    const late = await call(ANNA, { op: 'bot_takeover', matchId, seat: 2 });
    expect(late.status, JSON.stringify(late.body)).toBe(200);
    const takeover = db.rows('match_events').find((e) => e.type === 'bot_takeover')!;
    expect(takeover.actor_seat).toBe(2);
    expect((takeover.payload as { by: number }).by).toBe(0);
    // Beni can't act while a bot plays for him, but can reclaim.
    expect((await call(BENI, { op: 'act', matchId, action: { type: 'bid' } })).status).toBe(422);
    expect((await call(BENI, { op: 'reclaim', matchId })).status).toBe(200);
    expect(viewOf(matchId, BENI)!.seats[2].isBot).toBe(false);
  });

  it('leaving mid-game hands the seat to a bot; when all humans leave the bots finish and record the game', async () => {
    const { matchId } = await setupTable();
    await call(ANNA, { op: 'start', matchId });
    expect((await call(BENI, { op: 'leave', matchId })).status).toBe(200);
    expect((await call(ANNA, { op: 'leave', matchId })).status).toBe(200);
    const match = db.rows('matches').find((m) => m.id === matchId)!;
    expect(match.status).toBe('finished');
    expect(db.rows('games').filter((g) => g.match_id === matchId)).toHaveLength(2);
  });

  it('survives races: double join, simultaneous moves, simultaneous rematch', async () => {
    const created = await call(ANNA, { op: 'create', targetScore: 11 });
    const { matchId, code } = created.body as { matchId: string; code: string };
    const joins = await Promise.all([call(BENI, { op: 'join', code }), call(BENI, { op: 'join', code })]);
    expect(joins.map((j) => j.status)).toContain(200);
    expect(db.rows('match_seats').filter((s) => s.match_id === matchId && s.user_id === BENI)).toHaveLength(1);
    await call(ANNA, { op: 'add_bot', matchId, seat: 2 });
    await call(ANNA, { op: 'add_bot', matchId, seat: 3 });
    await call(ANNA, { op: 'start', matchId });

    // Two humans acting at the same moment: at most one wins, the log stays contiguous.
    for (let i = 0; i < 30; i++) {
      const a = viewOf(matchId, ANNA)!;
      const b = viewOf(matchId, BENI)!;
      const actions = [chooseAction(a, i), chooseAction(b, i)];
      const results = await Promise.all([
        actions[0] ? call(ANNA, { op: 'act', matchId, version: a.version, action: actions[0] }) : null,
        actions[1] ? call(BENI, { op: 'act', matchId, version: b.version, action: actions[1] }) : null,
      ]);
      for (const r of results) if (r) expect([200, 409, 422]).toContain(r.status);
      if (db.rows('matches').find((m) => m.id === matchId)!.status === 'finished') break;
    }
    const seqs = db.rows('match_events').filter((e) => e.match_id === matchId).map((e) => e.seq as number);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    const state = db.rows('match_states').find((s) => s.match_id === matchId)!.state as MatchState;
    expect(viewOf(matchId, ANNA)!.version).toBe(state.version);
  });

  it('stores only known table options and always the current gestrichen rule', async () => {
    const created = await call(ANNA, {
      op: 'create',
      targetScore: 11,
      options: { blind: false, gestrichenRule: 'vier', weli: 'trumpf', autoBidAnswer: 'ansage', evil: 1 },
    });
    const { matchId } = created.body as { matchId: string };
    const options = db.rows('matches').find((m) => m.id === matchId)?.options;
    expect(options).toEqual({ blind: false, gestrichenRule: 'vier', weli: 'trumpf', autoBidAnswer: 'first_turn' });

    const plain = await call(ANNA, { op: 'create', targetScore: 11, options: { weli: 'nonsense' } });
    const plainId = (plain.body as { matchId: string }).matchId;
    expect(db.rows('matches').find((m) => m.id === plainId)?.options).toMatchObject({ weli: 'schell', blind: true });
  });

  it('creates exactly one rematch even when both click at once', async () => {
    const { matchId } = await setupTable();
    await call(ANNA, { op: 'start', matchId });
    await call(BENI, { op: 'leave', matchId });
    await call(ANNA, { op: 'leave', matchId });
    const [r1, r2] = await Promise.all([call(ANNA, { op: 'rematch', matchId }), call(BENI, { op: 'rematch', matchId })]);
    expect(r1.body.code).toBe(r2.body.code);
    const live = db.rows('matches').filter((m) => m.code !== undefined && m.status === 'lobby');
    expect(live).toHaveLength(1);
  });

  it('handles leaving: host hand-over and abandoning an empty table', async () => {
    const created = await call(ANNA, { op: 'create', targetScore: 15 });
    const { matchId, code } = created.body as { matchId: string; code: string };
    await call(BENI, { op: 'join', code });
    expect((await call(ANNA, { op: 'leave', matchId })).status).toBe(200);
    expect(db.rows('matches').find((m) => m.id === matchId)!.host_id).toBe(BENI);
    expect((await call(BENI, { op: 'leave', matchId })).status).toBe(200);
    expect(db.rows('matches').find((m) => m.id === matchId)!.status).toBe('abandoned');
  });

  it('rejects junk input', async () => {
    expect((await call(ANNA, { op: 'create', targetScore: 12 })).status).toBe(400);
    expect((await call(ANNA, { op: 'nope' })).status).toBe(404);
    expect((await call(ANNA, { op: 'join', code: 'ZZZZZ' })).status).toBe(404);
  });
});
