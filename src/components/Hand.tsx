// Your hand: tap a card, or drag it onto the table. Remaining cards glide together (FLIP) instead of jumping.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CardBack, PlayingCard } from './PlayingCard';
import { cardId } from '../engine/cards.ts';
import type { Card } from '../engine/types.ts';

interface HandProps {
  cards: Card[];
  /** Face-down cards (Blindwatten partners before the Ansage). */
  hiddenCount: number;
  isDealer: boolean;
  active: boolean;
  locked: boolean;
  actionable: (card: Card) => boolean;
  dim: (card: Card) => boolean;
  onPick: (card: Card) => void;
  onDragOverTable: (over: boolean) => void;
  fan: (i: number, n: number, spread?: number) => number;
}

interface DragState {
  id: string;
  card: Card;
  pointerId: number;
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  moved: boolean;
  handTop: number;
}

/** Drag at least this far above the hand to play the card. */
const DROP_ABOVE_HAND = 24;
const DRAG_START = 8;

export function Hand({ cards, hiddenCount, isDealer, active, locked, actionable, dim, onPick, onDragOverTable, fan }: HandProps) {
  const handRef = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLButtonElement>());
  const lastRects = useRef(new Map<string, DOMRect>());
  const dragRef = useRef<DragState | null>(null);
  const [drag, setDrag] = useState<Pick<DragState, 'id' | 'dx' | 'dy' | 'moved'> & { over: boolean } | null>(null);
  const [played, setPlayed] = useState<string | null>(null);

  // FLIP: after every render, slide cards from where they were to where they are now.
  useLayoutEffect(() => {
    const next = new Map<string, DOMRect>();
    elements.current.forEach((el, id) => {
      const rect = el.getBoundingClientRect();
      next.set(id, rect);
      const before = lastRects.current.get(id);
      if (before && dragRef.current?.id !== id) {
        const dx = before.left - rect.left;
        if (Math.abs(dx) > 1 && typeof el.animate === 'function') {
          el.animate([{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0)' }], {
            duration: 280,
            easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
          });
        }
      }
    });
    lastRects.current = next;
  });

  // A dropped card stays invisible until the table takes it (or comes back if the move was refused).
  const ids = cards.map(cardId).join(',');
  useEffect(() => {
    if (!played) return undefined;
    if (!ids.split(',').includes(played)) {
      setPlayed(null);
      return undefined;
    }
    const t = window.setTimeout(() => setPlayed(null), 2500);
    return () => window.clearTimeout(t);
  }, [ids, played]);

  useEffect(() => {
    function move(e: PointerEvent) {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      d.dx = e.clientX - d.x0;
      d.dy = e.clientY - d.y0;
      if (!d.moved && Math.hypot(d.dx, d.dy) > DRAG_START) d.moved = true;
      if (!d.moved) return;
      e.preventDefault();
      const over = e.clientY < d.handTop - DROP_ABOVE_HAND;
      onDragOverTable(over);
      setDrag({ id: d.id, dx: d.dx, dy: d.dy, moved: true, over });
    }
    function end(e: PointerEvent) {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      dragRef.current = null;
      onDragOverTable(false);
      if (!d.moved) {
        setDrag(null);
        onPick(d.card);
        return;
      }
      const dropped = e.type === 'pointerup' && e.clientY < d.handTop - DROP_ABOVE_HAND;
      if (dropped) {
        setPlayed(d.id);
        onPick(d.card);
      }
      setDrag(null);
    }
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, [onPick, onDragOverTable]);

  function startDrag(e: React.PointerEvent<HTMLButtonElement>, card: Card) {
    if (locked || !actionable(card) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const handTop = handRef.current?.getBoundingClientRect().top ?? window.innerHeight;
    dragRef.current = { id: cardId(card), card, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, moved: false, handTop };
    setDrag({ id: cardId(card), dx: 0, dy: 0, moved: false, over: false });
  }

  const total = cards.length || hiddenCount;
  return (
    <div ref={handRef} className={`hand ${active ? 'hand-active' : ''}`} aria-label="Deine Karten">
      {isDealer ? (
        <span className="dealer-chip dealer-chip-me" title="Du gibst">
          G
        </span>
      ) : null}
      {hiddenCount > 0 && cards.length === 0
        ? Array.from({ length: hiddenCount }).map((_, i) => (
            <CardBack
              key={`back-${i}`}
              size="lg"
              style={{ ['--fan' as string]: `${fan(i, total, 4)}deg`, ['--lift' as string]: `${Math.abs(fan(i, total, 6))}px` }}
            />
          ))
        : null}
      {cards.map((card, i) => {
        const id = cardId(card);
        const can = !locked && actionable(card);
        const dragging = drag?.id === id && drag.moved;
        const style: React.CSSProperties & Record<string, string> = {
          ['--fan' as string]: `${fan(i, cards.length, 4)}deg`,
          ['--lift' as string]: `${Math.abs(fan(i, cards.length, 6))}px`,
        };
        if (dragging) {
          // The fan's rotate/translate properties would skew the drag; the card follows the finger exactly.
          style.rotate = '0deg';
          style.translate = `${drag.dx}px ${drag.dy + Math.abs(fan(i, cards.length, 6))}px`;
          style.scale = '1.08';
        }
        return (
          <PlayingCard
            key={id}
            card={card}
            size="lg"
            cardRef={(el) => {
              if (el) elements.current.set(id, el);
              else elements.current.delete(id);
            }}
            className={`hand-card ${can ? 'hand-card-live' : ''} ${dragging ? 'hand-card-drag' : ''} ${dragging && drag.over ? 'hand-card-drop' : ''} ${played === id ? 'hand-card-played' : ''}`}
            style={style}
            onPointerDown={can ? (e) => startDrag(e, card) : undefined}
            onClick={
              can
                ? (e) => {
                    // Mouse and touch are handled by the pointer events; this is the keyboard path.
                    if (e.detail === 0) onPick(card);
                  }
                : undefined
            }
            disabled={locked}
            highlight={can ? 'playable' : dim(card) ? 'dim' : null}
          />
        );
      })}
    </div>
  );
}
