// Minimal in-memory imitation of the supabase-js query builder subset used by the match edge function.
// Enough to run the real handler end to end in tests (no network, no Deno).

type Row = Record<string, unknown>;

const UNIQUE_KEYS: Record<string, string[][]> = {
  matches: [['id'], ['code']],
  match_seats: [['match_id', 'seat'], ['match_id', 'user_id']],
  match_states: [['match_id']],
  match_views: [['match_id', 'user_id']],
  match_events: [['match_id', 'seq']],
  games: [['id']],
  profiles: [['user_id']],
};

const PRIMARY: Record<string, string[]> = {
  matches: ['id'],
  match_seats: ['match_id', 'seat'],
  match_states: ['match_id'],
  match_views: ['match_id', 'user_id'],
  games: ['id'],
};

function defaults(table: string, row: Row): Row {
  if (table === 'matches') {
    return {
      id: crypto.randomUUID(),
      status: 'lobby',
      version: 0,
      score_a: 0,
      score_b: 0,
      winner_team: null,
      rematch_code: null,
      options: {},
      created_at: new Date().toISOString(),
      ...row,
    };
  }
  if (table === 'rounds') return { id: crypto.randomUUID(), ...row };
  return { ...row };
}

class Query implements PromiseLike<{ data: unknown; error: unknown }> {
  private filters: Array<(row: Row) => boolean> = [];
  private op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
  private payload: Row[] = [];
  private patch: Row = {};
  private orderBy: { col: string; asc: boolean } | null = null;
  private limitN: number | null = null;
  private mode: 'many' | 'single' | 'maybeSingle' = 'many';
  private returning = false;

  constructor(private db: FakeDb, private table: string) {}

  select(_cols?: string) {
    if (this.op !== 'select') this.returning = true;
    return this;
  }
  insert(rows: Row | Row[]) {
    this.op = 'insert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  upsert(rows: Row | Row[]) {
    this.op = 'upsert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  update(patch: Row) {
    this.op = 'update';
    this.patch = patch;
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }
  eq(col: string, value: unknown) {
    this.filters.push((row) => row[col] === value);
    return this;
  }
  is(col: string, value: null) {
    this.filters.push((row) => (row[col] ?? null) === value);
    return this;
  }
  in(col: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[col]));
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orderBy = { col, asc: opts?.ascending !== false };
    return this;
  }
  limit(n: number) {
    this.limitN = n;
    return this;
  }
  single() {
    this.mode = 'single';
    return this;
  }
  maybeSingle() {
    this.mode = 'maybeSingle';
    return this;
  }

  then<T1 = { data: unknown; error: unknown }, T2 = never>(
    onfulfilled?: ((value: { data: unknown; error: unknown }) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }

  private shape(rows: Row[]): { data: unknown; error: unknown } {
    const copy = rows.map((r) => structuredClone(r));
    if (this.mode === 'single') {
      return copy.length === 1 ? { data: copy[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'not single' } };
    }
    if (this.mode === 'maybeSingle') return { data: copy[0] ?? null, error: null };
    return { data: copy, error: null };
  }

  private execute(): { data: unknown; error: unknown } {
    this.db.calls += 1;
    const rows = this.db.rows(this.table);
    const matches = () => rows.filter((row) => this.filters.every((f) => f(row)));

    if (this.op === 'select') {
      let result = matches();
      if (this.orderBy) {
        const { col, asc } = this.orderBy;
        result = [...result].sort((a, b) => ((a[col] as number) > (b[col] as number) ? 1 : -1) * (asc ? 1 : -1));
      }
      if (this.limitN !== null) result = result.slice(0, this.limitN);
      return this.shape(result);
    }

    if (this.op === 'insert' || this.op === 'upsert') {
      const inserted: Row[] = [];
      for (const raw of this.payload) {
        const row = defaults(this.table, structuredClone(raw));
        const pk = PRIMARY[this.table];
        if (this.op === 'upsert' && pk) {
          const existing = rows.find((r) => pk.every((k) => r[k] === row[k]));
          if (existing) {
            Object.assign(existing, row);
            inserted.push(existing);
            continue;
          }
        }
        for (const keys of UNIQUE_KEYS[this.table] ?? []) {
          if (keys.some((k) => row[k] === null || row[k] === undefined)) continue; // partial unique index
          if (rows.some((r) => keys.every((k) => r[k] === row[k]))) {
            return { data: null, error: { code: '23505', message: `duplicate ${this.table} ${keys.join(',')}` } };
          }
        }
        rows.push(row);
        inserted.push(row);
      }
      return this.returning || this.mode !== 'many' ? this.shape(inserted) : { data: null, error: null };
    }

    if (this.op === 'update') {
      const hit = matches();
      for (const keys of UNIQUE_KEYS[this.table] ?? []) {
        for (const row of hit) {
          const next = { ...row, ...this.patch };
          if (keys.some((k) => next[k] === null || next[k] === undefined)) continue;
          if (rows.some((r) => r !== row && keys.every((k) => r[k] === next[k]))) {
            return { data: null, error: { code: '23505', message: `duplicate ${this.table}` } };
          }
        }
      }
      for (const row of hit) Object.assign(row, structuredClone(this.patch));
      return this.returning ? this.shape(hit) : { data: null, error: null };
    }

    const hit = new Set(matches());
    this.db.tables.set(
      this.table,
      rows.filter((r) => !hit.has(r)),
    );
    return { data: null, error: null };
  }
}

export class FakeDb {
  tables = new Map<string, Row[]>();
  calls = 0;

  rows(table: string): Row[] {
    if (!this.tables.has(table)) this.tables.set(table, []);
    return this.tables.get(table)!;
  }

  from(table: string) {
    return new Query(this, table);
  }

  /** Emulates public.commit_match_state (see supabase/migrations/20261211_review_fixes.sql). */
  async rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> {
    this.calls += 1;
    if (name !== 'commit_match_state') return { data: null, error: { message: `unknown rpc ${name}` } };
    // Yield once so concurrent requests can interleave like real network calls.
    await Promise.resolve();
    const matchId = args.p_match_id as string;
    const state = args.p_state as { version: number };
    const states = this.rows('match_states');
    const now = new Date().toISOString();
    if (args.p_prev_version === null) {
      if (states.some((r) => r.match_id === matchId)) return { data: false, error: null };
      states.push({ match_id: matchId, version: state.version, state: structuredClone(state), updated_at: now });
    } else {
      const row = states.find((r) => r.match_id === matchId && r.version === args.p_prev_version);
      if (!row) return { data: false, error: null };
      Object.assign(row, { version: state.version, state: structuredClone(state), updated_at: now });
    }
    const events = this.rows('match_events');
    let seq = Math.max(0, ...events.filter((e) => e.match_id === matchId).map((e) => e.seq as number));
    for (const event of args.p_events as Array<{ seat: number | null; type: string; payload: unknown }>) {
      events.push({ match_id: matchId, seq: ++seq, actor_seat: event.seat, type: event.type, payload: structuredClone(event.payload) });
    }
    const views = this.rows('match_views');
    for (const view of args.p_views as Array<{ user_id: string; version: number; view: unknown }>) {
      const existing = views.find((v) => v.match_id === matchId && v.user_id === view.user_id);
      if (!existing) views.push({ match_id: matchId, ...structuredClone(view) });
      else if ((existing.version as number) < view.version) Object.assign(existing, structuredClone(view));
    }
    const match = this.rows('matches').find((m) => m.id === matchId);
    if (match) {
      const patch = args.p_match as Record<string, unknown>;
      Object.assign(match, patch, { version: (match.version as number) + 1 });
    }
    for (const game of args.p_games as Array<Record<string, unknown>>) {
      const games = this.rows('games');
      if (games.some((g) => g.id === game.id)) continue;
      const { rounds, ...rest } = game;
      games.push({ ...rest, source: 'online', match_id: matchId });
      for (const round of rounds as Array<Record<string, unknown>>) {
        this.rows('rounds').push({ game_id: game.id, round_type: 'normal', ...round });
      }
    }
    return { data: true, error: null };
  }
}
