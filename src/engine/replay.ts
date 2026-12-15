// Rebuild a match from its event log (match_events rows, ordered by seq).
// The engine is deterministic given the seed, so the log of *decisions* (announcements, bids, responses,
// card plays, seat-controller changes) is enough to reproduce every deal, trick and score exactly.
import { applyAction, LEGACY_OPTIONS, newMatchState, setSeatController } from './rules.ts';
import type { Action, Card, MatchState, Rank, SeatInfo, Suit, TableOptions } from './types.ts';

export interface LoggedEvent {
  seq?: number;
  actor_seat?: number | null;
  seat?: number | null;
  type: string;
  payload: unknown;
}

function parseCard(id: string): Card {
  const [suit, rank] = id.split(':');
  return { suit: suit as Suit, rank: rank as Rank };
}

export function replayMatch(events: LoggedEvent[]): MatchState {
  const start = events.find((e) => e.type === 'match_start');
  if (!start) throw new Error('match_start event missing');
  const p = start.payload as {
    targetScore: 11 | 15 | 18;
    options: TableOptions;
    seed: number;
    firstDealer: number;
    startedAt?: string;
    seats: SeatInfo[];
  };
  let state = newMatchState({
    targetScore: p.targetScore,
    // Logs from before an option existed played with its legacy value; newer logs carry every option.
    options: { ...LEGACY_OPTIONS, ...p.options },
    seed: p.seed,
    firstDealer: p.firstDealer,
    startedAt: p.startedAt,
    seats: p.seats,
  }).state;

  for (const event of events) {
    const seat = (event.actor_seat ?? event.seat) as number;
    const payload = event.payload as Record<string, unknown>;
    let action: Action;
    switch (event.type) {
      case 'schlag':
        action = { type: 'schlag', rank: payload.rank as Rank };
        break;
      case 'trumpf':
        action = { type: 'trumpf', suit: payload.suit as Suit };
        break;
      case 'schoenere':
      case 'schoenere_accept':
      case 'schoenere_decline':
      case 'bid':
      case 'hold':
      case 'fold':
      case 'give_up':
        action = { type: event.type };
        break;
      case 'play':
        action = { type: 'play', card: parseCard(payload.card as string) };
        break;
      case 'bot_takeover':
      case 'reclaim':
        state = setSeatController(state, seat, event.type === 'bot_takeover').state;
        continue;
      default:
        continue; // derived events: match_start, deal, redeal, auto_bid, auto_bid_due, trick, round_end, game_end
    }
    state = applyAction(state, seat, action).state;
  }
  return state;
}
