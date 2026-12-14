// Turns a finished online match into Wattblock-compatible game records (one per human player,
// from that player's perspective: their team is always "A"), so the existing stats just work.
import { teamOf } from './rules.ts';
import type { MatchState, Team } from './types.ts';

type SeatLabel = 'A1' | 'B1' | 'A2' | 'B2';

export interface OnlineGameRecord {
  gameId: string;
  userId: string;
  playedAt: string;
  targetScore: 11 | 15 | 18;
  teamAPlayers: [string, string];
  teamBPlayers: [string, string];
  finalTotals: Record<Team, number>;
  winnerTeam: Team;
  firstRoundSchlagSeat: SeatLabel;
  firstRoundTrumpfSeat: SeatLabel;
  rounds: Array<{ orderIndex: number; team: Team; pointsAwarded: number; details: Record<string, unknown> }>;
}

/** Wattblock seat labels relative to `me`, in play order: me, left opponent, partner, right opponent. */
function relativeLabel(me: number, seat: number): SeatLabel {
  return (['A1', 'B1', 'A2', 'B2'] as SeatLabel[])[(seat - me + 4) % 4];
}

function deterministicUuid(matchId: string, seat: number): string {
  // Stable per (match, seat) so retries never create duplicates. Keeps UUID shape (version nibble 4 / variant 8).
  let h1 = 0x811c9dc5;
  let h2 = 0x1b873593;
  const input = `${matchId}:${seat}`;
  for (let i = 0; i < input.length; i++) {
    h1 = Math.imul(h1 ^ input.charCodeAt(i), 16777619) >>> 0;
    h2 = Math.imul(h2 ^ input.charCodeAt(i), 2246822519) >>> 0;
  }
  const hex = (n: number) => n.toString(16).padStart(8, '0');
  const a = hex(h1);
  const b = hex(h2);
  const c = hex(Math.imul(h1 ^ h2, 3266489917) >>> 0);
  const d = hex(Math.imul(h2 + 0x9e3779b9, 668265263) >>> 0);
  return `${a}-${b.slice(0, 4)}-4${b.slice(5, 8)}-8${c.slice(1, 4)}-${c.slice(4, 8)}${d}`;
}

export function buildGameRecords(state: MatchState, matchId: string, playedAt = new Date().toISOString()): OnlineGameRecord[] {
  if (state.phase !== 'game_over' || !state.winner) return [];
  const records: OnlineGameRecord[] = [];
  const firstRound = state.history[0];

  state.seats.forEach((info, seat) => {
    if (!info.userId) return;
    const myTeam = teamOf(seat);
    const flip = (team: Team): Team => (team === myTeam ? 'A' : 'B');
    const name = (offset: number) => state.seats[(seat + offset) % 4].name;

    records.push({
      gameId: deterministicUuid(matchId, seat),
      userId: info.userId,
      playedAt,
      targetScore: state.targetScore,
      teamAPlayers: [name(0), name(2)],
      teamBPlayers: [name(1), name(3)],
      finalTotals: { A: state.scores[myTeam], B: state.scores[myTeam === 'A' ? 'B' : 'A'] },
      winnerTeam: flip(state.winner!),
      firstRoundSchlagSeat: relativeLabel(seat, firstRound?.schlagSeat ?? 1),
      firstRoundTrumpfSeat: relativeLabel(seat, firstRound?.trumpfSeat ?? 0),
      rounds: state.history.map((round, index) => ({
        orderIndex: index + 1,
        team: flip(round.winner),
        pointsAwarded: round.points,
        details: {
          schlag: round.schlag,
          trumpf: round.trumpf,
          reason: round.reason,
          tricksWon: { A: round.tricksWon[myTeam], B: round.tricksWon[myTeam === 'A' ? 'B' : 'A'] },
          myRole: seat === round.schlagSeat ? 'schlag' : seat === round.trumpfSeat ? 'trumpf' : 'blind',
          raisedBy: round.lastBidTeam ? flip(round.lastBidTeam) : null,
        },
      })),
    });
  });

  return records;
}
