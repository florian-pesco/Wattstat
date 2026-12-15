import type { Card, Rank, Suit } from './types.ts';

export const SUITS: Suit[] = ['herz', 'schellen', 'eichel', 'laub'];
/** Natural order, low → high. The Weli ('6') exists only in Schellen. */
export const RANKS: Rank[] = ['6', '7', '8', '9', '10', 'U', 'O', 'K', 'A'];

export const SUIT_LABEL: Record<Suit, string> = {
  herz: 'Herz',
  schellen: 'Schell',
  eichel: 'Eichel',
  laub: 'Laub',
};

export const RANK_LABEL: Record<Rank, string> = {
  '6': 'Weli',
  '7': '7',
  '8': '8',
  '9': '9',
  '10': '10',
  U: 'U',
  O: 'O',
  K: 'K',
  A: 'A',
};

export const RANK_NAME: Record<Rank, string> = {
  '6': 'Weli',
  '7': 'Sieben',
  '8': 'Acht',
  '9': 'Neun',
  '10': 'Zehn',
  U: 'Unter',
  O: 'Ober',
  K: 'König',
  A: 'Ass',
};

export function isWeli(card: Card): boolean {
  return card.rank === '6';
}

export function cardId(card: Card): string {
  return `${card.suit}:${card.rank}`;
}

export function sameCard(a: Card, b: Card): boolean {
  return a.suit === b.suit && a.rank === b.rank;
}

export function cardName(card: Card): string {
  if (isWeli(card)) return 'Weli';
  return `${SUIT_LABEL[card.suit]} ${RANK_NAME[card.rank]}`;
}

/** 33 cards: 4 suits × 7..Ass plus the Weli (Schellen 6). */
export function fullDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      if (rank === '6' && suit !== 'schellen') continue;
      deck.push({ suit, rank });
    }
  }
  return deck;
}

export function rankValue(rank: Rank): number {
  return RANKS.indexOf(rank);
}

/** The Guter (Guate): trump card one rank above the Schlag; Ass → trump 7; Weli as Schlag → none. */
export function guterOf(schlag: Rank, trumpf: Suit): Card | null {
  if (schlag === '6') return null;
  if (schlag === 'A') return { suit: trumpf, rank: '7' };
  const next = RANKS[rankValue(schlag) + 1];
  return { suit: trumpf, rank: next };
}

export function rechterOf(schlag: Rank, trumpf: Suit): Card {
  return schlag === '6' ? { suit: 'schellen', rank: '6' } : { suit: trumpf, rank: schlag };
}

export type CardRole = 'guter' | 'rechter' | 'blinder' | 'trumpf' | 'plain';

/**
 * `weliTrump`: table option "Weli = kleinster Trumpf". The Weli then counts as the lowest trump of whatever
 * suit is Trumpf (for winning tricks and for Trumpfzwang). Default: it is just the lowest Schell.
 */
export function cardRole(card: Card, schlag: Rank, trumpf: Suit, weliTrump = false): CardRole {
  const guter = guterOf(schlag, trumpf);
  if (guter && sameCard(card, guter)) return 'guter';
  if (sameCard(card, rechterOf(schlag, trumpf))) return 'rechter';
  if (card.rank === schlag) return 'blinder';
  if (card.suit === trumpf) return 'trumpf';
  if (weliTrump && isWeli(card)) return 'trumpf';
  return 'plain';
}

/** Does this card count as a trump when it is led (triggers Trumpfzwang)? Guter and Rechter count. */
export function isTrumpLead(card: Card, schlag: Rank, trumpf: Suit, weliTrump = false): boolean {
  const role = cardRole(card, schlag, trumpf, weliTrump);
  return role === 'guter' || role === 'rechter' || role === 'trumpf';
}

/**
 * Strength of a card within a trick. Higher wins.
 * Guter > Rechter > Blinde (first played wins) > trumps by rank > led suit by rank > rest (0).
 */
export function cardPower(card: Card, playIndex: number, ledSuit: Suit, schlag: Rank, trumpf: Suit, weliTrump = false): number {
  const role = cardRole(card, schlag, trumpf, weliTrump);
  if (role === 'guter') return 500;
  if (role === 'rechter') return 400;
  if (role === 'blinder') return 300 - playIndex;
  if (role === 'trumpf') return 200 + rankValue(card.rank);
  if (card.suit === ledSuit) return 100 + rankValue(card.rank);
  return 0;
}

export function trickWinnerIndex(cards: Card[], schlag: Rank, trumpf: Suit, weliTrump = false): number {
  // A Weli led as a trump leads the trump suit, so later Schell cards do not follow it.
  const ledSuit = weliTrump && isWeli(cards[0]) && cardRole(cards[0], schlag, trumpf, true) === 'trumpf' ? trumpf : cards[0].suit;
  let best = 0;
  let bestPower = -1;
  cards.forEach((card, index) => {
    const power = cardPower(card, index, ledSuit, schlag, trumpf, weliTrump);
    if (power > bestPower) {
      bestPower = power;
      best = index;
    }
  });
  return best;
}

// ---- Deterministic RNG (mulberry32), state kept in the match state ----

export function nextRandom(state: number): [number, number] {
  let t = (state + 0x6d2b79f5) >>> 0;
  const nextState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return [value, nextState];
}

export function shuffle<T>(items: T[], rngState: number): [T[], number] {
  const result = [...items];
  let state = rngState;
  for (let i = result.length - 1; i > 0; i--) {
    const [value, next] = nextRandom(state);
    state = next;
    const j = Math.floor(value * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return [result, state];
}
