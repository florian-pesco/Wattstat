// Pure data types for the Watten engine. Shared by the browser and the Supabase edge function,
// so this folder must stay dependency-free and use explicit `.ts` import extensions (Deno).

export type Suit = 'herz' | 'schellen' | 'eichel' | 'laub';
/** '6' only exists as the Weli (Schellen 6). U = Unter, O = Ober, K = König, A = Ass (Sau). */
export type Rank = '6' | '7' | '8' | '9' | '10' | 'U' | 'O' | 'K' | 'A';
export type Team = 'A' | 'B';
export type Seat = 0 | 1 | 2 | 3;

export interface Card {
  suit: Suit;
  rank: Rank;
}

export type GestrichenRule =
  /** Wattstat house rule (matches the Wattblock): leader at target−2 & gap ≥ 3 → automatic Drei; at target−1 & gap ≥ 4 → automatic Vier. */
  | 'house'
  /** watten.org: a team at ≥ target−2 that leads by ≥ 4 faces an automatic Vier. */
  | 'vier';

export interface TableOptions {
  /** Blindwatten (South Tyrol default): only the two announcers know Schlag and Trumpf. */
  blind: boolean;
  gestrichenRule: GestrichenRule;
  /** 'schell' (default): the Weli is the lowest Schell. 'trumpf': it is the lowest trump in every suit. Missing = 'schell'. */
  weli?: 'schell' | 'trumpf';
  /**
   * When the gestrichen team answers an automatic bid. 'first_turn' (engine 2026.12.15+): its announcer decides on
   * their first turn of the round, so a Trumpf announcer first sees the other three cards of trick 1.
   * Missing = 'ansage' (older tables): right after the Ansage, by either partner.
   */
  autoBidAnswer?: 'ansage' | 'first_turn';
}

export interface SeatInfo {
  name: string;
  /** Bot-controlled right now (a bot seat, or a human seat handed to a bot). */
  isBot: boolean;
  userId: string | null;
}

export interface TrickCard {
  seat: Seat;
  card: Card;
}

export interface Trick {
  leader: Seat;
  cards: TrickCard[];
  winner: Seat | null;
}

export interface PendingBid {
  team: Team;
  seat: Seat | null;
  /** Stake if the other team holds. */
  to: number;
  /** Automatic bid from the gestrichen rule. */
  auto: boolean;
  /** Only this seat may answer (the gestrichen team's announcer); null/missing = either opponent. */
  decider?: Seat | null;
}

export interface BidRecord {
  team: Team;
  seat: Seat | null;
  to: number;
  auto: boolean;
  accepted: boolean | null;
}

export interface SchoenereRequest {
  by: Seat;
  /** The opposing announcer, who decides. */
  to: Seat;
}

export type RoundPhase = 'schlag' | 'trumpf' | 'play' | 'done';

export type RoundEndReason = 'tricks' | 'fold' | 'give_up';

export interface RoundResult {
  winner: Team;
  points: number;
  reason: RoundEndReason;
}

export interface RoundState {
  number: number;
  dealer: Seat;
  schlagSeat: Seat;
  trumpfSeat: Seat;
  phase: RoundPhase;
  hands: Card[][];
  initialHands: Card[][];
  /** Cards a seat legitimately saw while cutting/dealing (cutter: bottom card; dealer: top+bottom of the stock). */
  peeks: Card[][];
  schlag: Rank | null;
  trumpf: Suit | null;
  stake: number;
  lastBidTeam: Team | null;
  pendingBid: PendingBid | null;
  /** Automatic bid that is already made but is answered only on the decider's first turn. */
  deferredBid?: PendingBid | null;
  bids: BidRecord[];
  /** Open "Schönere?" request: an announcer asked the opposing announcer for new cards (optional for older saved states). */
  schoenere?: SchoenereRequest | null;
  /** Announcers who already asked for a Schönere this round (each may ask once). */
  schoenereAsked?: Seat[];
  /** Accepted Schönere this round. */
  redeals?: number;
  tricks: Trick[];
  current: Trick;
  turn: Seat;
  tricksWon: Record<Team, number>;
  result: RoundResult | null;
}

export interface RoundSummary {
  number: number;
  dealer: Seat;
  schlagSeat: Seat;
  trumpfSeat: Seat;
  schlag: Rank | null;
  trumpf: Suit | null;
  winner: Team;
  points: number;
  reason: RoundEndReason;
  tricksWon: Record<Team, number>;
  scoresAfter: Record<Team, number>;
  /** Which team raised last (null = played for 2). */
  lastBidTeam: Team | null;
}

export interface MatchState {
  version: number;
  options: TableOptions;
  targetScore: 11 | 15 | 18;
  seats: SeatInfo[];
  seed: number;
  rng: number;
  startedAt: string;
  scores: Record<Team, number>;
  phase: 'playing' | 'game_over';
  winner: Team | null;
  round: RoundState;
  /** Final trick of the previous round, so clients can still show who took it after the redeal. */
  lastFinishedTrick?: Trick | null;
  history: RoundSummary[];
}

export type Action =
  | { type: 'schlag'; rank: Rank }
  | { type: 'trumpf'; suit: Suit }
  | { type: 'play'; card: Card }
  | { type: 'schoenere' }
  | { type: 'schoenere_accept' }
  | { type: 'schoenere_decline' }
  | { type: 'bid' }
  | { type: 'hold' }
  | { type: 'fold' }
  | { type: 'give_up' };

export interface EngineEvent {
  seat: number | null;
  type: string;
  payload: unknown;
}

export interface Outcome {
  state: MatchState;
  events: EngineEvent[];
}

export interface LegalActions {
  cards: Card[];
  schlagOptions: Rank[];
  trumpfOptions: Suit[];
  canBid: boolean;
  bidBlockedReason: string | null;
  canRespond: boolean;
  canGiveUp: boolean;
  /** May ask the opposing announcer for new cards ("Schönere?"). */
  canSchoenere: boolean;
  /** Must accept or decline an open Schönere request. */
  canAnswerSchoenere: boolean;
}

export interface PlayerView {
  version: number;
  mySeat: Seat;
  myTeam: Team;
  options: TableOptions;
  targetScore: number;
  seats: Array<{ name: string; isBot: boolean; team: Team; cardCount: number; userId: string | null }>;
  scores: Record<Team, number>;
  gamePhase: 'playing' | 'game_over';
  winner: Team | null;
  round: {
    number: number;
    dealer: Seat;
    schlagSeat: Seat;
    trumpfSeat: Seat;
    phase: RoundPhase;
    /** Null when you are blind and the round is still running. */
    schlag: Rank | null;
    trumpf: Suit | null;
    knowsAnnouncement: boolean;
    /** Empty while `handHidden`. */
    hand: Card[];
    /** Blindwatten: the blind partners pick up their cards only once Schlag and Trumpf are announced. */
    handHidden?: boolean;
    peeks: Card[];
    stake: number;
    lastBidTeam: Team | null;
    pendingBid: PendingBid | null;
    /** Automatic bid waiting for the gestrichen announcer's first turn (public). */
    deferredBid?: PendingBid | null;
    /** Every bid this round, in order (public: everyone hears the calls). */
    bids?: BidRecord[];
    schoenere: SchoenereRequest | null;
    /** How many Schönere were accepted this round (new cards for both announcers). */
    redeals: number;
    current: Trick;
    /** Completed tricks whose cards are still face up (Blindwatten: trick 1 until trick 2 is done). */
    openTricks: Trick[];
    /** Most recently completed trick (for the "who took it" animation). */
    lastTrick: (Trick & { index: number }) | null;
    trickWinners: Seat[];
    turn: Seat;
    tricksWon: Record<Team, number>;
    gestrichen: Record<Team, boolean>;
  };
  legal: LegalActions;
  history: RoundSummary[];
}
