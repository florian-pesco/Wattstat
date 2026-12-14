import { supabase } from './supabase';
import type { Action, PlayerView, TableOptions } from '../engine/types.ts';

export interface MatchRow {
  id: string;
  code: string;
  host_id: string;
  status: 'lobby' | 'playing' | 'finished' | 'abandoned';
  target_score: 11 | 15 | 18;
  score_a: number;
  score_b: number;
  winner_team: 'A' | 'B' | null;
  version: number;
  rematch_code: string | null;
  options: Partial<TableOptions> | null;
  updated_at: string;
}

export interface SeatRow {
  match_id: string;
  seat: number;
  user_id: string | null;
  is_bot: boolean;
  display_name: string;
}

export class MatchApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) {
    throw new MatchApiError('Online-Spiel braucht eine Supabase-Verbindung.', 0);
  }
  const { data, error } = await supabase.functions.invoke('match', { body });
  if (error) {
    // FunctionsHttpError carries the response; surface the server's German message.
    const context = (error as { context?: Response }).context;
    if (context && typeof context.json === 'function') {
      try {
        const payload = await context.json();
        throw new MatchApiError(payload?.error ?? error.message, context.status);
      } catch (inner) {
        if (inner instanceof MatchApiError) throw inner;
      }
    }
    throw new MatchApiError(error.message, 0);
  }
  return data as T;
}

export const matchApi = {
  create: (targetScore: number, options: TableOptions) =>
    call<{ matchId: string; code: string }>({ op: 'create', targetScore, options }),
  join: (code: string, seat?: number) => call<{ matchId: string; code: string }>({ op: 'join', code, seat }),
  move: (matchId: string, seat: number) => call<object>({ op: 'move', matchId, seat }),
  leave: (matchId: string) => call<object>({ op: 'leave', matchId }),
  addBot: (matchId: string, seat: number) => call<object>({ op: 'add_bot', matchId, seat }),
  removeSeat: (matchId: string, seat: number) => call<object>({ op: 'remove_seat', matchId, seat }),
  start: (matchId: string) => call<{ version: number }>({ op: 'start', matchId }),
  act: (matchId: string, action: Action, version: number) => call<{ version: number }>({ op: 'act', matchId, action, version }),
  botTakeover: (matchId: string, seat: number) => call<object>({ op: 'bot_takeover', matchId, seat }),
  reclaim: (matchId: string) => call<object>({ op: 'reclaim', matchId }),
  rematch: (matchId: string) => call<{ code: string }>({ op: 'rematch', matchId }),
};

/** Resolves a table code (tables are otherwise only visible to the people sitting at them). */
export async function fetchTableByCode(code: string): Promise<{ match: MatchRow; seats: SeatRow[] } | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('get_table', { p_code: code });
  if (error) throw error;
  return (data as { match: MatchRow; seats: SeatRow[] } | null) ?? null;
}

export async function fetchSeats(matchId: string): Promise<SeatRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('match_seats').select('*').eq('match_id', matchId).order('seat');
  if (error) throw error;
  return (data ?? []) as SeatRow[];
}

export async function fetchMyView(matchId: string, userId: string): Promise<PlayerView | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('match_views')
    .select('view')
    .eq('match_id', matchId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return (data?.view as PlayerView) ?? null;
}

export async function fetchMyActiveMatches(userId: string): Promise<Array<MatchRow & { seats: SeatRow[] }>> {
  if (!supabase) return [];
  const { data: mySeats, error } = await supabase.from('match_seats').select('match_id').eq('user_id', userId);
  if (error) throw error;
  const ids = (mySeats ?? []).map((row: { match_id: string }) => row.match_id);
  if (ids.length === 0) return [];
  const { data, error: matchError } = await supabase
    .from('matches')
    .select('*, seats:match_seats(*)')
    .in('id', ids)
    .in('status', ['lobby', 'playing'])
    .order('updated_at', { ascending: false })
    .limit(10);
  if (matchError) throw matchError;
  return (data ?? []) as Array<MatchRow & { seats: SeatRow[] }>;
}
