// Database orchestration for the match edge function. All game logic lives in ./engine (pure, unit-tested).
// Every game step is committed atomically by the SQL function `commit_match_state`
// (compare-and-swap on the state version + events + views + match row + finished game records).
import {
  advanceBots,
  applyAction,
  buildGameRecords,
  EngineError,
  newMatchState,
  projectView,
  setSeatController,
  waitingSeats,
} from './engine/index.ts';
import type { Action, EngineEvent, MatchState, SeatInfo, TableOptions } from './engine/index.ts';

// deno-lint-ignore no-explicit-any
export type Db = any;

interface Result {
  status: number;
  body: unknown;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BOT_NAMES = ['Sepp (Bot)', 'Moidl (Bot)', 'Luis (Bot)', 'Burgl (Bot)'];
/** How long the table must have waited on a player before someone else may hand their seat to a bot. */
export const TAKEOVER_AFTER_MS = 45_000;

function ok(body: unknown): Result {
  return { status: 200, body };
}

function fail(status: number, error: string): Result {
  return { status, body: { error } };
}

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

interface SeatRow {
  match_id: string;
  seat: number;
  user_id: string | null;
  is_bot: boolean;
  display_name: string;
}

interface MatchRow {
  id: string;
  code: string;
  host_id: string | null;
  status: 'lobby' | 'playing' | 'finished' | 'abandoned';
  target_score: 11 | 15 | 18;
  version: number;
  rematch_code: string | null;
  options: Partial<TableOptions> | null;
}

function sanitizeOptions(raw: unknown): TableOptions {
  const input = (raw ?? {}) as Partial<TableOptions>;
  return {
    blind: input.blind !== false,
    gestrichenRule: input.gestrichenRule === 'vier' ? 'vier' : 'house',
    weli: input.weli === 'trumpf' ? 'trumpf' : 'schell',
    // Not a host choice: every table started with this engine uses the current rule.
    autoBidAnswer: 'first_turn',
  };
}

async function loadMatch(db: Db, matchId: string): Promise<MatchRow | null> {
  const { data, error } = await db.from('matches').select('*').eq('id', matchId).maybeSingle();
  if (error) throw error;
  return data;
}

async function loadSeats(db: Db, matchId: string): Promise<SeatRow[]> {
  const { data, error } = await db.from('match_seats').select('*').eq('match_id', matchId).order('seat');
  if (error) throw error;
  return data ?? [];
}

async function usernameOf(db: Db, userId: string): Promise<string> {
  const { data } = await db.from('profiles').select('username').eq('user_id', userId).maybeSingle();
  return data?.username ?? 'Spieler';
}

/** Lobby changes: bump updated_at so Realtime subscribers refetch. */
async function touchMatch(db: Db, matchId: string, patch: Record<string, unknown> = {}) {
  const { error } = await db.from('matches').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', matchId);
  if (error) throw error;
}

function seatInfos(seats: SeatRow[]): SeatInfo[] {
  return [0, 1, 2, 3].map((seat) => {
    const row = seats.find((s) => s.seat === seat);
    return { name: row?.display_name ?? `Platz ${seat + 1}`, isBot: row?.is_bot ?? true, userId: row?.user_id ?? null };
  });
}

function stamp(events: EngineEvent[]): EngineEvent[] {
  const at = new Date().toISOString();
  return events.map((event) => ({ ...event, payload: { ...(event.payload as Record<string, unknown>), at } }));
}

/** Atomically persist a new state. Returns false if someone else committed first. */
async function commit(db: Db, matchId: string, previousVersion: number | null, state: MatchState, events: EngineEvent[]): Promise<boolean> {
  const finished = state.phase === 'game_over';
  // Views go to every human seat in the authoritative state (bot-controlled humans keep watching).
  const views = state.seats
    .map((info, seat) => ({ info, seat }))
    .filter(({ info }) => info.userId)
    .map(({ info, seat }) => ({ user_id: info.userId, version: state.version, view: projectView(state, seat) }));
  const games = finished
    ? buildGameRecords(state, matchId).map((record) => ({
        id: record.gameId,
        user_id: record.userId,
        played_at: record.playedAt,
        target_score: record.targetScore,
        team_a_players: record.teamAPlayers,
        team_b_players: record.teamBPlayers,
        final_total_a: record.finalTotals.A,
        final_total_b: record.finalTotals.B,
        winner_team: record.winnerTeam,
        first_round_schlag_seat: record.firstRoundSchlagSeat,
        first_round_trumpf_seat: record.firstRoundTrumpfSeat,
        rounds: record.rounds.map((round) => ({
          order_index: round.orderIndex,
          winner_team: round.team,
          points_awarded: round.pointsAwarded,
          details: round.details,
        })),
      }))
    : [];

  const { data, error } = await db.rpc('commit_match_state', {
    p_match_id: matchId,
    p_prev_version: previousVersion,
    p_state: state,
    p_events: stamp(events),
    p_views: views,
    p_match: {
      status: finished ? 'finished' : 'playing',
      score_a: state.scores.A,
      score_b: state.scores.B,
      winner_team: state.winner ?? null,
    },
    p_games: games,
  });
  if (error) throw error;
  return data === true;
}

async function loadState(db: Db, matchId: string): Promise<{ state: MatchState; updatedAt: string } | null> {
  const { data, error } = await db.from('match_states').select('state, updated_at').eq('match_id', matchId).maybeSingle();
  if (error) throw error;
  return data ? { state: data.state as MatchState, updatedAt: data.updated_at as string } : null;
}

type Mutation = (state: MatchState, meta: { updatedAt: string }) => { state: MatchState; events: EngineEvent[] };

/** Load → mutate → run bots → commit, retrying on concurrent writes. */
async function mutateState(db: Db, matchId: string, mutate: Mutation): Promise<Result> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const loaded = await loadState(db, matchId);
    if (!loaded) return fail(409, 'Das Spiel hat noch nicht begonnen.');
    let outcome;
    try {
      outcome = mutate(loaded.state, { updatedAt: loaded.updatedAt });
    } catch (error) {
      if (error instanceof EngineError) return fail(422, error.message);
      throw error;
    }
    const botOutcome = advanceBots(outcome.state);
    const saved = await commit(db, matchId, loaded.state.version, botOutcome.state, [...outcome.events, ...botOutcome.events]);
    if (saved) return ok({ version: botOutcome.state.version });
  }
  return fail(409, 'Gleichzeitige Änderung – bitte nochmal versuchen.');
}

function seatOfUser(state: MatchState, userId: string): number {
  return state.seats.findIndex((s) => s.userId === userId);
}

async function createMatch(
  db: Db,
  userId: string,
  targetScore: number,
  options: TableOptions,
  seatsTemplate?: SeatRow[],
): Promise<MatchRow> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    const { data, error } = await db
      .from('matches')
      .insert({ code, host_id: userId, target_score: targetScore, options })
      .select('*')
      .single();
    if (error) {
      if (String(error.code) === '23505') continue;
      throw error;
    }
    const seats = seatsTemplate
      ? seatsTemplate.map((s) => ({ match_id: data.id, seat: s.seat, user_id: s.user_id, is_bot: !s.user_id, display_name: s.display_name }))
      : [{ match_id: data.id, seat: 0, user_id: userId, is_bot: false, display_name: await usernameOf(db, userId) }];
    const { error: seatError } = await db.from('match_seats').insert(seats);
    if (seatError) throw seatError;
    return data;
  }
  throw new Error('Konnte keinen Tischcode erzeugen.');
}

export async function handleRequest(db: Db, userId: string, rawBody: unknown): Promise<Result> {
  const body = (rawBody ?? {}) as Record<string, unknown>;
  const op = body.op;

  try {
    if (op === 'create') {
      const target = Number(body.targetScore);
      if (![11, 15, 18].includes(target)) return fail(400, 'Ungültige Zielpunkte.');
      const match = await createMatch(db, userId, target, sanitizeOptions(body.options));
      return ok({ matchId: match.id, code: match.code });
    }

    if (op === 'join') {
      const code = String(body.code ?? '').trim().toUpperCase();
      const { data: match, error } = await db.from('matches').select('*').eq('code', code).maybeSingle();
      if (error) throw error;
      if (!match) return fail(404, 'Tisch nicht gefunden.');
      const seats = await loadSeats(db, match.id);
      if (seats.some((s) => s.user_id === userId)) return ok({ matchId: match.id, code: match.code });
      if (match.status !== 'lobby') return fail(409, 'Das Spiel läuft schon – nur Mitspieler können zurück an den Tisch.');
      const wanted = typeof body.seat === 'number' ? body.seat : null;
      const free = [0, 1, 2, 3].filter((seat) => !seats.some((s) => s.seat === seat && s.user_id));
      const seat = wanted !== null && free.includes(wanted) ? wanted : free[0];
      if (seat === undefined) return fail(409, 'Der Tisch ist voll.');
      const displayName = await usernameOf(db, userId);
      const occupant = seats.find((s) => s.seat === seat);
      if (occupant) {
        // Replace a bot only if it is still a bot (conditional update instead of delete+insert).
        const { data: claimed, error: claimError } = await db
          .from('match_seats')
          .update({ user_id: userId, is_bot: false, display_name: displayName })
          .eq('match_id', match.id)
          .eq('seat', seat)
          .is('user_id', null)
          .select('seat');
        if (claimError) {
          if (String(claimError.code) === '23505') return ok({ matchId: match.id, code: match.code });
          throw claimError;
        }
        if (!claimed || claimed.length === 0) return fail(409, 'Platz wurde gerade besetzt.');
      } else {
        const { error: insertError } = await db
          .from('match_seats')
          .insert({ match_id: match.id, seat, user_id: userId, is_bot: false, display_name: displayName });
        if (insertError) {
          if (String(insertError.code) === '23505') return fail(409, 'Platz wurde gerade besetzt – bitte nochmal.');
          throw insertError;
        }
      }
      await touchMatch(db, match.id);
      return ok({ matchId: match.id, code: match.code });
    }

    const matchId = String(body.matchId ?? '');
    const match = await loadMatch(db, matchId);
    if (!match) return fail(404, 'Tisch nicht gefunden.');
    const seats = await loadSeats(db, match.id);
    const mySeat = seats.find((s) => s.user_id === userId);
    const isHost = match.host_id === userId;

    if (op === 'move') {
      if (match.status !== 'lobby' || !mySeat) return fail(409, 'Platzwechsel nur vor dem Spiel.');
      const target = Number(body.seat);
      const occupant = seats.find((s) => s.seat === target);
      if (!(target >= 0 && target <= 3) || (occupant && occupant.user_id)) return fail(409, 'Platz ist besetzt.');
      if (occupant) await db.from('match_seats').delete().eq('match_id', match.id).eq('seat', target).is('user_id', null);
      const { error } = await db.from('match_seats').update({ seat: target }).eq('match_id', match.id).eq('seat', mySeat.seat);
      if (error) {
        if (String(error.code) === '23505') return fail(409, 'Platz wurde gerade besetzt.');
        throw error;
      }
      await touchMatch(db, match.id);
      return ok({});
    }

    if (op === 'leave') {
      if (!mySeat) return ok({});
      if (match.status === 'playing') {
        // Leaving mid-game hands your seat to a bot; if every human leaves, the bots finish the game.
        await db.from('match_seats').update({ is_bot: true }).eq('match_id', match.id).eq('seat', mySeat.seat);
        return await mutateState(db, match.id, (state) => {
          const seat = seatOfUser(state, userId);
          if (seat < 0) throw new EngineError('Du sitzt nicht an diesem Tisch.');
          return setSeatController(state, seat, true, seat);
        });
      }
      if (match.status !== 'lobby') return ok({});
      await db.from('match_seats').delete().eq('match_id', match.id).eq('seat', mySeat.seat);
      const remainingHumans = seats.filter((s) => s.user_id && s.user_id !== userId);
      if (remainingHumans.length === 0) {
        await touchMatch(db, match.id, { status: 'abandoned' });
      } else if (isHost) {
        await touchMatch(db, match.id, { host_id: remainingHumans[0].user_id });
      } else {
        await touchMatch(db, match.id);
      }
      return ok({});
    }

    if (op === 'add_bot' || op === 'remove_seat') {
      if (!isHost || match.status !== 'lobby') return fail(403, 'Nur der Gastgeber kann das vor dem Spiel.');
      const seat = Number(body.seat);
      if (!(seat >= 0 && seat <= 3)) return fail(400, 'Ungültiger Platz.');
      const occupant = seats.find((s) => s.seat === seat);
      if (op === 'add_bot') {
        if (occupant) return fail(409, 'Platz ist besetzt.');
        const { error } = await db
          .from('match_seats')
          .insert({ match_id: match.id, seat, user_id: null, is_bot: true, display_name: BOT_NAMES[seat] });
        if (error) {
          if (String(error.code) === '23505') return fail(409, 'Platz ist besetzt.');
          throw error;
        }
      } else {
        if (!occupant || occupant.user_id === userId) return fail(409, 'Diesen Platz kannst du nicht räumen.');
        await db.from('match_seats').delete().eq('match_id', match.id).eq('seat', seat);
      }
      await touchMatch(db, match.id);
      return ok({});
    }

    if (op === 'start') {
      if (!isHost) return fail(403, 'Nur der Gastgeber kann starten.');
      if (match.status !== 'lobby') return fail(409, 'Das Spiel läuft bereits.');
      if (seats.length !== 4) return fail(409, 'Es braucht vier Spieler – leere Plätze mit Bots füllen.');
      // Claim the lobby first so concurrent joins/moves/starts can't change the seating underneath us.
      const { data: claimed, error: claimError } = await db
        .from('matches')
        .update({ status: 'playing', updated_at: new Date().toISOString() })
        .eq('id', match.id)
        .eq('status', 'lobby')
        .select('id');
      if (claimError) throw claimError;
      if (!claimed || claimed.length === 0) return fail(409, 'Das Spiel wurde schon gestartet.');
      try {
        const finalSeats = await loadSeats(db, match.id);
        if (finalSeats.length !== 4) throw new EngineError('Es braucht vier Spieler – leere Plätze mit Bots füllen.');
        const seed = randomSeed();
        const created = newMatchState({
          targetScore: match.target_score,
          seats: seatInfos(finalSeats),
          seed,
          firstDealer: seed % 4,
          options: sanitizeOptions(match.options),
        });
        const botOutcome = advanceBots(created.state);
        const saved = await commit(db, match.id, null, botOutcome.state, [...created.events, ...botOutcome.events]);
        if (!saved) throw new EngineError('Das Spiel wurde schon gestartet.');
        return ok({ version: botOutcome.state.version });
      } catch (error) {
        await touchMatch(db, match.id, { status: 'lobby' });
        if (error instanceof EngineError) return fail(409, error.message);
        throw error;
      }
    }

    if (op === 'act') {
      if (match.status !== 'playing') return fail(409, 'Das Spiel läuft nicht.');
      const action = body.action as Action;
      const expected = typeof body.version === 'number' ? body.version : null;
      return await mutateState(db, match.id, (state) => {
        // The authoritative seating is the one frozen into the state at start.
        const seat = seatOfUser(state, userId);
        if (seat < 0) throw new EngineError('Du sitzt nicht an diesem Tisch.');
        if (state.seats[seat].isBot) throw new EngineError('Gerade spielt ein Bot für dich – erst wieder übernehmen.');
        if (expected !== null && expected !== state.version) {
          throw new EngineError('Der Tisch hat sich inzwischen verändert – Ansicht wird aktualisiert.');
        }
        return applyAction(state, seat, action);
      });
    }

    if (op === 'bot_takeover' || op === 'reclaim') {
      if (match.status !== 'playing') return fail(409, 'Das Spiel läuft nicht.');
      const requested = Number(body.seat);
      let targetSeat = -1;
      const result = await mutateState(db, match.id, (state, meta) => {
        const mine = seatOfUser(state, userId);
        if (mine < 0) throw new EngineError('Du sitzt nicht an diesem Tisch.');
        if (op === 'reclaim') {
          targetSeat = mine;
          if (!state.seats[mine].isBot) throw new EngineError('Du spielst schon selbst.');
          return setSeatController(state, mine, false, mine);
        }
        if (!(requested >= 0 && requested <= 3)) throw new EngineError('Ungültiger Platz.');
        targetSeat = requested;
        const target = state.seats[requested];
        if (!target.userId || target.isBot) throw new EngineError('Dieser Platz wird schon von einem Bot gespielt.');
        if (requested !== mine) {
          // Only for someone who is holding up the table – never as a tactical move.
          const waitedMs = Date.now() - new Date(meta.updatedAt).getTime();
          if (!waitingSeats(state).includes(requested as 0 | 1 | 2 | 3) || waitedMs < TAKEOVER_AFTER_MS) {
            throw new EngineError(`Erst wenn ${target.name} länger als ${TAKEOVER_AFTER_MS / 1000} s nicht reagiert.`);
          }
        }
        return setSeatController(state, requested, true, mine);
      });
      if (result.status === 200 && targetSeat >= 0) {
        await db.from('match_seats').update({ is_bot: op === 'bot_takeover' }).eq('match_id', match.id).eq('seat', targetSeat);
      }
      return result;
    }

    if (op === 'rematch') {
      if (!mySeat) return fail(403, 'Du sitzt nicht an diesem Tisch.');
      if (match.status !== 'finished') return fail(409, 'Erst das Spiel fertig spielen.');
      if (match.rematch_code) return ok({ code: match.rematch_code });
      // Same seating (teams stay together); the requester hosts. Claim the slot atomically.
      const template = seats.map((s) => ({ ...s, is_bot: !s.user_id }));
      const next = await createMatch(db, userId, match.target_score, sanitizeOptions(match.options), template);
      const { data: claimed, error: claimError } = await db
        .from('matches')
        .update({ rematch_code: next.code, updated_at: new Date().toISOString() })
        .eq('id', match.id)
        .is('rematch_code', null)
        .select('id');
      if (claimError) throw claimError;
      if (!claimed || claimed.length === 0) {
        await touchMatch(db, next.id, { status: 'abandoned' });
        const fresh = await loadMatch(db, match.id);
        return ok({ code: fresh?.rematch_code });
      }
      return ok({ code: next.code, matchId: next.id });
    }

    return fail(400, 'Unbekannte Aktion.');
  } catch (error) {
    console.error(error);
    return fail(500, 'Serverfehler – bitte nochmal versuchen.');
  }
}
