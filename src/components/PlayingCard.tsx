import { useState } from 'react';
import type { Card, Suit } from '../engine/types.ts';
import { cardName } from '../engine/cards.ts';

const SUIT_COLOR: Record<Suit, string> = {
  herz: '#c0262d',
  schellen: '#d08a12',
  eichel: '#7a4a1c',
  laub: '#2f7a32',
};

/** Scans of a 19th-century Salzburger Blatt, brightened (public domain, see public/cards/ATTRIBUTION.md). */
export function cardImage(card: Card): string {
  return `/cards/${card.suit}-${card.rank}.webp`;
}

export function SuitIcon({ suit, size = 24 }: { suit: Suit; size?: number }) {
  const color = SUIT_COLOR[suit];
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      {suit === 'herz' ? (
        <path d="M16 28 C 6 20, 2 14, 4 9 C 6 4, 12 3, 16 9 C 20 3, 26 4, 28 9 C 30 14, 26 20, 16 28 Z" fill={color} />
      ) : null}
      {suit === 'schellen' ? (
        <g>
          <circle cx="16" cy="17" r="11" fill={color} />
          <path d="M5.5 14 H 26.5" stroke="#7a4a00" strokeWidth="2.2" />
          <path d="M5.8 19 H 26.2" stroke="#7a4a00" strokeWidth="1.4" />
          <circle cx="16" cy="23" r="2.2" fill="#3a2200" />
          <path d="M16 23 V 28" stroke="#3a2200" strokeWidth="1.6" />
          <circle cx="16" cy="5" r="2" fill="#7a4a00" />
        </g>
      ) : null}
      {suit === 'eichel' ? (
        <g>
          <ellipse cx="16" cy="20" rx="7.5" ry="9" fill="#c98a2b" />
          <path d="M7 13 C 7 6, 25 6, 25 13 C 22 15, 10 15, 7 13 Z" fill={color} />
          <path d="M9 11 L 23 11 M 10 13 L 22 13" stroke="#4f2d0c" strokeWidth="0.9" />
          <path d="M16 6 V 2" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
        </g>
      ) : null}
      {suit === 'laub' ? (
        <g>
          <path d="M16 3 C 27 9, 27 21, 16 27 C 5 21, 5 9, 16 3 Z" fill={color} />
          <path d="M16 6 V 31" stroke="#1d4d20" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M16 12 L 11 9 M16 12 L 21 9 M16 18 L 10 14.5 M16 18 L 22 14.5" stroke="#1d4d20" strokeWidth="1.1" />
        </g>
      ) : null}
    </svg>
  );
}

export type CardSize = 'xs' | 'sm' | 'md' | 'lg';

interface PlayingCardProps {
  card: Card;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onPointerDown?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  cardRef?: React.Ref<HTMLButtonElement>;
  disabled?: boolean;
  highlight?: 'playable' | 'winner' | 'dim' | null;
  size?: CardSize;
  title?: string;
  className?: string;
  style?: React.CSSProperties;
}

/** Only the card picture itself, like a real deck: no corner index, no hints. */
function CardFace({ card, size }: { card: Card; size: CardSize }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <span className="card-fallback">
      <SuitIcon suit={card.suit} size={size === 'xs' ? 16 : size === 'sm' ? 24 : 40} />
    </span>
  ) : (
    <img className="card-face" src={cardImage(card)} alt="" draggable={false} onError={() => setFailed(true)} />
  );
}

export function PlayingCard({ card, onClick, onPointerDown, cardRef, disabled, highlight, size = 'md', title, className = '', style }: PlayingCardProps) {
  const label = cardName(card);
  const classes = `playing-card card-${size} ${highlight ? `card-${highlight}` : ''} ${className}`;

  if (onClick || onPointerDown) {
    return (
      <button
        ref={cardRef}
        type="button"
        className={classes}
        style={style}
        onClick={onClick}
        onPointerDown={onPointerDown}
        disabled={disabled}
        aria-label={label}
        title={title ?? label}
      >
        <CardFace card={card} size={size} />
      </button>
    );
  }

  return (
    <div className={classes} style={style} role="img" aria-label={label} title={title ?? label}>
      <CardFace card={card} size={size} />
    </div>
  );
}

export function CardBack({ size = 'xs', style }: { size?: CardSize; style?: React.CSSProperties }) {
  return <div className={`playing-card card-back card-${size}`} style={style} aria-hidden="true" />;
}
