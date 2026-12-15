import { isGestrichen, knowsAnnouncement, legalActions, teamOf } from './rules.ts';
import type { MatchState, PlayerView, Seat, Trick } from './types.ts';

/** Everything `seat` is allowed to know. Never includes other players' cards or (when blind) Schlag/Trumpf. */
export function projectView(state: MatchState, seat: number): PlayerView {
  const s = seat as Seat;
  const round = state.round;
  const knows = knowsAnnouncement(state, s);
  // Blindwatten: the partners leave their cards face down until Schlag and Trumpf are announced.
  const announcing = round.phase === 'schlag' || round.phase === 'trumpf';
  const handHidden = state.options.blind && announcing && s !== round.schlagSeat && s !== round.trumpfSeat;
  const lastIndex = round.tricks.length - 1;
  const lastTrick: (Trick & { index: number }) | null =
    lastIndex >= 0
      ? { ...round.tricks[lastIndex], index: lastIndex }
      : state.lastFinishedTrick
        ? { ...state.lastFinishedTrick, index: -1 }
        : null;

  return {
    version: state.version,
    mySeat: s,
    myTeam: teamOf(s),
    options: state.options,
    targetScore: state.targetScore,
    seats: state.seats.map((info, index) => ({
      name: info.name,
      isBot: info.isBot,
      team: teamOf(index),
      cardCount: round.hands[index]?.length ?? 0,
      userId: info.userId,
    })),
    scores: { ...state.scores },
    gamePhase: state.phase,
    winner: state.winner,
    round: {
      number: round.number,
      dealer: round.dealer,
      schlagSeat: round.schlagSeat,
      trumpfSeat: round.trumpfSeat,
      phase: round.phase,
      // The Trumpf announcer learns the Schlag before choosing; the Schlag announcer learns the Trumpf after.
      schlag: knows ? round.schlag : null,
      trumpf: knows ? round.trumpf : null,
      knowsAnnouncement: knows,
      hand: handHidden ? [] : [...(round.hands[s] ?? [])],
      handHidden,
      peeks: [...(round.peeks[s] ?? [])],
      stake: round.stake,
      lastBidTeam: round.lastBidTeam,
      pendingBid: round.pendingBid,
      deferredBid: round.deferredBid ?? null,
      bids: round.bids.map((bid) => ({ ...bid })),
      schoenere: round.schoenere ?? null,
      redeals: round.redeals ?? 0,
      current: round.current,
      // Blindwatten: the first trick stays face up until the second is complete.
      openTricks: round.tricks.length === 1 ? [round.tricks[0]] : [],
      lastTrick,
      trickWinners: round.tricks.map((t) => t.winner as Seat),
      turn: round.turn,
      tricksWon: { ...round.tricksWon },
      gestrichen: {
        A: isGestrichen(state.scores.A, state.targetScore),
        B: isGestrichen(state.scores.B, state.targetScore),
      },
    },
    legal: legalActions(state, s),
    history: state.history,
  };
}
