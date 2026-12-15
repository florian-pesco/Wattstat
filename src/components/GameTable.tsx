import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CardBack, PlayingCard } from './PlayingCard';
import { Hand } from './Hand';
import { useTablePacing } from './tablePacing';
import type { Dealing } from './tablePacing';
import { cardId, cardName, guterOf, RANK_NAME, rankValue, rechterOf, SUIT_LABEL, SUITS } from '../engine/cards.ts';
import type { Action, BidRecord, Card, PlayerView, RoundSummary, Seat, Team, Trick, TrickCard } from '../engine/types.ts';

interface GameTableProps {
  view: PlayerView;
  matchId: string;
  rematchCode: string | null;
  online: Set<string>;
  busy: boolean;
  error: string | null;
  onAct: (action: Action) => void;
  onTakeover: (seat: number) => void;
  onReclaim: () => void;
  onLeave?: () => void;
  onRematch: () => void;
  /** Offline practice against bots: no seat management, no posting. */
  practice?: boolean;
  /** Extra entries for the table menu (e.g. "new practice game"). */
  menuExtra?: React.ReactNode;
}

export type Position = 'bottom' | 'left' | 'top' | 'right';

/** Play order is clockwise: the next seat sits to my left. */
export function positionOf(seat: number, mySeat: number): Position {
  return (['bottom', 'left', 'top', 'right'] as Position[])[(seat - mySeat + 4) % 4];
}

/** Suit by suit, high to low – the same order for everyone and all round long (no hints from sorting). */
function sortHand(hand: Card[]): Card[] {
  const weight = (card: Card) => SUITS.indexOf(card.suit) * 20 + rankValue(card.rank);
  return [...hand].sort((a, b) => weight(b) - weight(a));
}

const other = (team: Team): Team => (team === 'A' ? 'B' : 'A');

function reasonText(round: RoundSummary, myTeam: Team): string {
  if (round.reason === 'fold') return 'Gebot abgelehnt';
  if (round.reason === 'give_up') return 'Aufgegeben';
  return `${round.tricksWon[myTeam]} Stiche zu ${round.tricksWon[other(myTeam)]}`;
}

/** Fan rotation for card i of n, in degrees. */
function fan(i: number, n: number, spread = 5): number {
  return (i - (n - 1) / 2) * spread;
}

export function GameTable({
  view,
  rematchCode,
  online,
  busy,
  error,
  onAct,
  onTakeover,
  onReclaim,
  onLeave,
  onRematch,
  practice = false,
  menuExtra,
}: GameTableProps) {
  const round = view.round;
  const me = view.mySeat;
  const myTeam = view.myTeam;
  const legal = view.legal;
  const { stage, bubbles, banner, busy: replaying, dismissRound, deal } = useTablePacing(view);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dropReady, setDropReady] = useState(false);

  const gameOver = view.gamePhase === 'game_over';
  const locked = busy || replaying;
  const pending = round.pendingBid;
  const hand = useMemo(() => sortHand(round.hand), [round.hand]);
  const legalIds = new Set(legal.cards.map(cardId));
  const canPlay = !locked && legal.cards.length > 0;
  const pickSchlag = !locked && legal.schlagOptions.length > 0;
  const pickTrumpf = !locked && legal.trumpfOptions.length > 0;
  const scores = stage.scores ?? view.scores;
  const tricksWon = stage.tricksWon ?? round.tricksWon;
  const shownTrick: TrickCard[] = stage.trick ?? round.current.cards;
  const stake = stage.stake ?? round.stake;
  const bids = (round.bids ?? []).slice(0, stage.bids ?? undefined);
  const seatName = (seat: number) => (seat === me ? 'Du' : view.seats[seat].name);
  const firstTrick = useFirstTrick(view, stage.trick, replaying, stage.hideCards);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const activeSeat: Seat | null = (() => {
    if (gameOver || replaying) return null;
    if (round.schoenere) return round.schoenere.to;
    if (round.phase === 'schlag') return round.schlagSeat;
    if (round.phase === 'trumpf') return round.trumpfSeat;
    if (round.phase === 'play' && pending?.decider !== undefined && pending?.decider !== null) return pending.decider;
    if (round.phase === 'play' && !pending) return round.turn;
    return null;
  })();

  function actionable(card: Card): boolean {
    return pickSchlag || pickTrumpf || (canPlay && legalIds.has(cardId(card)));
  }

  function pick(card: Card) {
    if (pickSchlag) return onAct({ type: 'schlag', rank: card.rank });
    if (pickTrumpf) return onAct({ type: 'trumpf', suit: card.suit });
    if (canPlay && legalIds.has(cardId(card))) return onAct({ type: 'play', card });
    return undefined;
  }

  const cardsHidden = stage.hideCards;
  const handHidden = Boolean(round.handHidden) && !cardsHidden;

  return (
    <section className={`stube ${stage.dealing ? 'stube-dealing' : ''}`} aria-label="Spieltisch">
      <header className="stube-top">
        <Slate view={view} scores={scores} tricksWon={cardsHidden ? { A: 0, B: 0 } : tricksWon} />
        <StakeBadge view={view} stake={cardsHidden ? 2 : stake} bids={cardsHidden ? [] : bids} />
        <button type="button" className="menu-button" aria-label="Tisch-Menü" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
        <InfoBar view={view} hidden={cardsHidden} />
      </header>

      <div className={`felt-wrap ${dropReady ? 'felt-drop-ready' : ''}`}>
        <div className="felt" />

        {([1, 2, 3] as const).map((offset) => {
          const seat = ((me + offset) % 4) as Seat;
          return (
            <SeatView
              key={seat}
              view={view}
              seat={seat}
              active={activeSeat === seat}
              offline={Boolean(!practice && view.seats[seat].userId && !view.seats[seat].isBot && !online.has(view.seats[seat].userId!))}
              bubble={bubbles[seat]}
              bid={cardsHidden ? null : lastBidOf(bids, seat, pending)}
              cardsHidden={cardsHidden}
            />
          );
        })}

        {firstTrick ? <FirstTrick trick={firstTrick} me={me} seatName={seatName} /> : null}

        <div className={`trick ${stage.collecting && stage.winner !== null ? `trick-collect-${positionOf(stage.winner, me)}` : ''}`} aria-live="polite">
          <span className="trick-target" aria-hidden="true" />
          {shownTrick.map(({ seat, card }) => (
            <PlayingCard
              key={cardId(card)}
              card={card}
              size="md"
              className={`trick-card trick-${positionOf(seat, me)}`}
              highlight={stage.winner === seat ? 'winner' : null}
            />
          ))}
          {stage.winner !== null && !stage.collecting ? (
            <span className="trick-caption">{stage.winner === me ? 'Dein Stich' : `Stich für ${seatName(stage.winner)}`}</span>
          ) : null}
        </div>

        {stage.dealing ? <DealDeck dealing={stage.dealing} me={me} onDeal={deal} /> : null}

        {banner ? (
          <span key={banner.id} className={banner.hot ? 'banner banner-hot' : 'banner'} role="status">
            {banner.text}
          </span>
        ) : null}

        {stage.round ? <RoundResult view={view} summary={stage.round} onContinue={dismissRound} /> : null}
      </div>

      <div className="stube-bottom">
        <div className="status">
          {bubbles[me] ? (
            <span key={bubbles[me]!.id} className={bubbles[me]!.hot ? 'bubble bubble-me bubble-hot' : 'bubble bubble-me'} role="status">
              {bubbles[me]!.text}
            </span>
          ) : null}
          <ActionPanel view={view} locked={locked} replaying={replaying} seatName={seatName} onAct={onAct} myBid={cardsHidden ? null : lastBidOf(bids, me, pending)} />
          {error ? <p className="table-error">{error}</p> : null}
          {view.seats[me].isBot && !gameOver && !practice ? (
            <button className="btn btn-gold" type="button" disabled={busy} onClick={onReclaim}>
              Wieder selbst spielen
            </button>
          ) : null}
        </div>

        <Hand
          cards={cardsHidden ? [] : hand}
          hiddenCount={handHidden ? view.seats[me].cardCount : 0}
          isDealer={round.dealer === me}
          active={activeSeat === me}
          locked={locked}
          actionable={actionable}
          dim={(card) => canPlay && !legalIds.has(cardId(card))}
          onPick={pick}
          onDragOverTable={setDropReady}
          fan={fan}
        />
      </div>

      {gameOver && !replaying ? (
        <GameOverOverlay view={view} practice={practice} rematchCode={rematchCode} busy={busy} onRematch={onRematch} />
      ) : null}

      {menuOpen ? (
        <TableMenu
          view={view}
          practice={practice}
          online={online}
          busy={busy}
          onClose={() => setMenuOpen(false)}
          onTakeover={onTakeover}
          onLeave={onLeave}
          onAct={onAct}
          extra={menuExtra}
        />
      ) : null}
    </section>
  );
}

/** The bid marker for a seat: its latest bid this round, and whether it is still open. */
interface SeatBid {
  to: number;
  open: boolean;
}

function lastBidOf(bids: BidRecord[], seat: Seat, pending: PlayerView['round']['pendingBid']): SeatBid | null {
  for (let i = bids.length - 1; i >= 0; i--) {
    const bid = bids[i];
    if (bid.seat === seat) return { to: bid.to, open: i === bids.length - 1 && Boolean(pending && pending.seat === seat) };
  }
  return null;
}

/**
 * Blindwatten: trick 1 stays face up until trick 2 is done. Keep it on show while the replay catches up,
 * but not while trick 1 itself is still being played on the felt.
 */
function useFirstTrick(view: PlayerView, stageTrick: TrickCard[] | null, replaying: boolean, hidden: boolean): Trick | null {
  const remembered = useRef<{ round: number; trick: Trick } | null>(null);
  const live = view.round.openTricks[0] ?? null;
  if (live) remembered.current = { round: view.round.number, trick: live };
  if (hidden) return null;
  const candidate = live ?? (replaying && remembered.current?.round === view.round.number ? remembered.current.trick : null);
  if (!candidate) return null;
  if (stageTrick && stageTrick.length > 0 && stageTrick.some((tc) => candidate.cards.some((c) => cardId(c.card) === cardId(tc.card)))) {
    return null;
  }
  return candidate;
}

function Pips({ count, mine = false }: { count: number; mine?: boolean }) {
  return (
    <span className="pip-row" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <i key={i} className={i < count ? (mine ? 'pip pip-mine' : 'pip pip-theirs') : 'pip'} />
      ))}
    </span>
  );
}

/** Score area: points (chalk) and this round's tricks, always top left. */
function Slate({ view, scores, tricksWon }: { view: PlayerView; scores: Record<Team, number>; tricksWon: Record<Team, number> }) {
  const mine = view.myTeam;
  return (
    <div
      className="slate"
      aria-label={`Stand ${scores[mine]} zu ${scores[other(mine)]}, gespielt auf ${view.targetScore}. Stiche ${tricksWon[mine]} zu ${tricksWon[other(mine)]}.`}
    >
      <div className={view.round.gestrichen[mine] ? 'slate-team gestrichen' : 'slate-team'}>
        <span>Ihr</span>
        <strong>{scores[mine]}</strong>
        <Pips count={tricksWon[mine]} mine />
      </div>
      <i className="slate-rule" />
      <div className={view.round.gestrichen[other(mine)] ? 'slate-team gestrichen' : 'slate-team'}>
        <span>Gegner</span>
        <strong>{scores[other(mine)]}</strong>
        <Pips count={tricksWon[other(mine)]} />
      </div>
      <span className="slate-target">auf {view.targetScore}</span>
    </div>
  );
}

/** What the round is worth, and who raised it. */
function StakeBadge({ view, stake, bids }: { view: PlayerView; stake: number; bids: BidRecord[] }) {
  const last = bids[bids.length - 1] ?? null;
  const pending = view.round.pendingBid;
  const deferred = view.round.deferredBid ?? null;
  const open = Boolean(last && last.accepted === null && (pending || deferred));
  const ours = last ? last.team === view.myTeam : false;
  let who: string | null = null;
  if (last) {
    const name = last.seat === null ? null : last.seat === view.mySeat ? 'Du' : view.seats[last.seat].name;
    if (last.auto) who = open ? `Gestrichen: um ${last.to}?` : 'Gestrichen';
    else if (open) who = `${name} ${last.seat === view.mySeat ? 'bietest' : 'bietet'} ${last.to}!`;
    else who = `${name} ${last.seat === view.mySeat ? 'hast' : 'hat'} geboten`;
  }
  return (
    <div className={`stake ${stake > 2 ? 'stake-hot' : ''} ${open ? 'stake-open' : ''}`} aria-label={`Es geht um ${stake}${who ? `. ${who}` : ''}`}>
      <span key={stake} className="stake-coin">
        {stake}
      </span>
      <span className="stake-text">
        <span className="stake-label">Es geht um</span>
        {who ? <span className={`stake-who ${ours ? 'stake-who-ours' : 'stake-who-theirs'}`}>{who}</span> : null}
      </span>
    </div>
  );
}

/** Your knowledge about this round, always in the same strip under the score. */
function InfoBar({ view, hidden }: { view: PlayerView; hidden: boolean }) {
  const round = view.round;
  const me = view.mySeat;
  const [showPeeks, setShowPeeks] = useState(false);
  const name = (seat: number) => (seat === me ? 'du' : view.seats[seat].name);
  const weliTrump = view.options.weli === 'trumpf';

  let body: React.ReactNode;
  if (hidden) {
    body = <span className="info-quiet">Neue Runde…</span>;
  } else if (round.phase === 'schlag' || round.phase === 'trumpf') {
    const iAnnounce = me === round.schlagSeat || me === round.trumpfSeat;
    body = (
      <>
        <span className="info-label">Ansage</span>
        <strong>
          {round.phase === 'schlag'
            ? `${name(round.schlagSeat) === 'du' ? 'Du sagst' : `${name(round.schlagSeat)} sagt`} den Schlag`
            : round.schlag && iAnnounce
              ? `Schlag ${RANK_NAME[round.schlag]} – ${name(round.trumpfSeat) === 'du' ? 'du sagst' : `${name(round.trumpfSeat)} sagt`} Trumpf`
              : `${name(round.trumpfSeat) === 'du' ? 'Du sagst' : `${name(round.trumpfSeat)} sagt`} Trumpf`}
        </strong>
        {round.handHidden ? <span className="info-sub">Du bist blind: Karten aufnehmen erst nach der Ansage.</span> : null}
      </>
    );
  } else if (round.knowsAnnouncement && round.schlag) {
    const rechter = round.trumpf ? rechterOf(round.schlag, round.trumpf) : null;
    const guter = round.trumpf ? guterOf(round.schlag, round.trumpf) : null;
    const partner = view.options.blind ? (round.schlagSeat === me ? view.seats[round.trumpfSeat].name : round.trumpfSeat === me ? view.seats[round.schlagSeat].name : null) : null;
    body = (
      <>
        {rechter ? <PlayingCard card={rechter} size="xs" title={`Rechter: ${cardName(rechter)}`} /> : null}
        <span className={partner ? 'info-label info-secondary' : 'info-label'}>{partner ? `Nur du & ${partner} wisst` : 'Angesagt'}</span>
        <strong>
          {RANK_NAME[round.schlag]} · {round.trumpf ? SUIT_LABEL[round.trumpf] : '…'}
        </strong>
        {guter ? <span className="info-sub">Guter: {cardName(guter)}</span> : null}
        {weliTrump ? <span className="info-sub">Weli = Trumpf</span> : null}
      </>
    );
  } else {
    body = (
      <>
        <span className="info-label">Du bist blind</span>
        <strong>Schau, wer was sticht.</strong>
        {round.peeks.length > 0 ? (
          <button type="button" className="link-button" onClick={() => setShowPeeks((s) => !s)}>
            {showPeeks ? 'ausblenden' : 'beim Abheben gesehen'}
          </button>
        ) : null}
        {showPeeks ? (
          <span className="peeks">
            {round.peeks.map((card) => (
              <PlayingCard key={cardId(card)} card={card} size="xs" />
            ))}
          </span>
        ) : null}
      </>
    );
  }
  return (
    <div className="infobar" role="status">
      {body}
    </div>
  );
}

function SeatView({
  view,
  seat,
  active,
  offline,
  bubble,
  bid,
  cardsHidden,
}: {
  view: PlayerView;
  seat: Seat;
  active: boolean;
  offline: boolean;
  bubble?: { text: string; hot: boolean; id: number };
  bid: SeatBid | null;
  cardsHidden: boolean;
}) {
  const info = view.seats[seat];
  const round = view.round;
  const position = positionOf(seat, view.mySeat);
  const partner = info.team === view.myTeam;
  const count = cardsHidden ? 0 : info.cardCount;
  return (
    <div className={`seat seat-${position} ${active ? 'seat-active' : ''} ${offline ? 'seat-offline' : ''} ${partner ? 'seat-partner' : ''}`}>
      {bubble ? (
        <span key={bubble.id} className={bubble.hot ? 'bubble bubble-hot' : 'bubble'} role="status">
          {bubble.text}
        </span>
      ) : null}
      <div className="seat-backs" aria-label={`${count} Karten`}>
        {Array.from({ length: count }).map((_, i) => (
          <CardBack key={i} style={{ transform: `rotate(${fan(i, count, 8)}deg)` }} />
        ))}
      </div>
      <span className="seat-name">
        {round.dealer === seat ? (
          <span className="dealer-chip" title="Gibt">
            G
          </span>
        ) : null}
        {info.name}
        {offline ? <span className="seat-note"> · offline</span> : null}
      </span>
      <span className="seat-tags">
        {partner ? <span className="seat-tag seat-tag-partner">Partner</span> : null}
        {round.schlagSeat === seat ? <span className="seat-tag">Schlag</span> : null}
        {round.trumpfSeat === seat ? <span className="seat-tag">Trumpf</span> : null}
        {bid ? <span className={`seat-tag seat-bid ${bid.open ? 'seat-bid-open' : ''}`}>{bid.open ? `bietet ${bid.to}!` : `hat ${bid.to} geboten`}</span> : null}
      </span>
    </div>
  );
}

/** Trick 1 as it lies on the table: a cross, each card in front of who played it. */
function FirstTrick({ trick, me, seatName }: { trick: Trick; me: Seat; seatName: (seat: number) => string }) {
  return (
    <div className="first-trick" aria-label={`Erster Stich, liegt offen. Gewonnen von ${trick.winner === null ? '?' : seatName(trick.winner)}.`}>
      <span className="first-trick-label">1. Stich</span>
      <div className="first-trick-cross">
        {trick.cards.map(({ card, seat }) => (
          <PlayingCard
            key={cardId(card)}
            card={card}
            size="sm"
            className={`ft-card ft-${positionOf(seat, me)}`}
            highlight={trick.winner === seat ? 'winner' : null}
          />
        ))}
      </div>
    </div>
  );
}

const SHUFFLE_QUIPS = ['', 'Gut gemischt.', 'Nochmal!', 'Jetzt passt’s.', 'Die Karten werden schon weich…', 'Geben, nit mischen!'];

/** The deck in the middle. The dealer may shuffle it (just for fun – the real shuffle is the server's), then deal. */
function DealDeck({ dealing, me, onDeal }: { dealing: Dealing; me: Seat; onDeal: () => void }) {
  const [shuffles, setShuffles] = useState(0);
  const order = [1, 2, 3, 0].map((offset) => positionOf((dealing.dealer + offset) % 4, me));
  const shuffle = () => setShuffles((n) => n + 1);
  return (
    <div className={`deal deal-from-${positionOf(dealing.dealer, me)} deal-${dealing.phase}`}>
      {dealing.phase === 'deck' ? (
        <>
          <button type="button" className="deck" onClick={shuffle} aria-label="Mischen">
            <span key={shuffles} className={shuffles > 0 ? 'deck-half deck-left riffle' : 'deck-half deck-left'}>
              <CardBack size="sm" />
              <CardBack size="sm" />
            </span>
            <span key={`r${shuffles}`} className={shuffles > 0 ? 'deck-half deck-right riffle' : 'deck-half deck-right'}>
              <CardBack size="sm" />
              <CardBack size="sm" />
            </span>
          </button>
          <p className="deal-hint">{shuffles === 0 ? 'Du gibst. Tipp aufs Paket zum Mischen.' : SHUFFLE_QUIPS[Math.min(shuffles, SHUFFLE_QUIPS.length - 1)] || `${shuffles}× gemischt`}</p>
          <div className="btn-row btn-row-center">
            <button className="btn btn-ghost btn-small" type="button" onClick={shuffle}>
              Mischen
            </button>
            <button className="btn btn-gold btn-small" type="button" onClick={onDeal}>
              Austeilen
            </button>
          </div>
        </>
      ) : (
        <div className="deal-fly" aria-hidden="true">
          {/* Two packets per player, starting left of the dealer. */}
          {Array.from({ length: 8 }).map((_, i) => (
            <CardBack key={i} size="sm" style={{ animationName: `fly-${order[i % 4]}`, animationDelay: `${i * 0.11}s` }} />
          ))}
        </div>
      )}
    </div>
  );
}

function ActionPanel({
  view,
  locked,
  replaying,
  seatName,
  onAct,
  myBid,
}: {
  view: PlayerView;
  locked: boolean;
  replaying: boolean;
  seatName: (seat: number) => string;
  onAct: (action: Action) => void;
  myBid: SeatBid | null;
}) {
  const round = view.round;
  const legal = view.legal;
  const pending = round.pendingBid;
  const deferred = round.deferredBid ?? null;
  if (view.gamePhase === 'game_over') return null;
  if (replaying) {
    return <p className="prompt prompt-quiet prompt-wait">{' '}</p>;
  }

  if (round.schoenere) {
    if (legal.canAnswerSchoenere) {
      return (
        <div className="action-block">
          <p className="prompt prompt-hot">{seatName(round.schoenere.by)} will eine Schönere</p>
          <p className="prompt-sub">Ja heißt: ihr beide werft eure Karten zurück und bekommt fünf neue.</p>
          <div className="btn-row">
            <button className="btn btn-gold" type="button" disabled={locked} onClick={() => onAct({ type: 'schoenere_accept' })}>
              Ja, neue Karten
            </button>
            <button className="btn btn-ghost" type="button" disabled={locked} onClick={() => onAct({ type: 'schoenere_decline' })}>
              Nein, behalten
            </button>
          </div>
        </div>
      );
    }
    return (
      <p className="prompt prompt-quiet">
        {round.schoenere.by === view.mySeat ? `Du fragst ${seatName(round.schoenere.to)} um eine Schönere…` : `${seatName(round.schoenere.by)} fragt um eine Schönere…`}
      </p>
    );
  }

  const schoenereButton = legal.canSchoenere ? (
    <button className="btn btn-ghost btn-small" type="button" disabled={locked} onClick={() => onAct({ type: 'schoenere' })} title="Neue Karten für beide Ansager verlangen">
      Schönere?
    </button>
  ) : null;

  if (legal.schlagOptions.length > 0) {
    return (
      <div className="action-block">
        <p className="prompt prompt-me">Sag den Schlag an</p>
        <p className="prompt-sub">Tipp oder zieh eine Karte: ihr Wert wird der Schlag.</p>
        {schoenereButton ? <div className="btn-row">{schoenereButton}</div> : null}
      </div>
    );
  }
  if (legal.trumpfOptions.length > 0) {
    return (
      <div className="action-block">
        <p className="prompt prompt-me">Schlag ist {round.schlag ? RANK_NAME[round.schlag] : '?'} – sag Trumpf an</p>
        <p className="prompt-sub">Tipp oder zieh eine Karte: ihre Farbe wird Trumpf.</p>
        {schoenereButton ? <div className="btn-row">{schoenereButton}</div> : null}
      </div>
    );
  }
  if (round.phase === 'schlag') return <p className="prompt prompt-quiet">{seatName(round.schlagSeat)} sagt den Schlag an…</p>;
  if (round.phase === 'trumpf') return <p className="prompt prompt-quiet">{seatName(round.trumpfSeat)} sagt den Trumpf an…</p>;

  if (pending && legal.canRespond) {
    const fallback = round.stake;
    return (
      <div className="action-block">
        <p className="prompt prompt-hot">
          {pending.auto ? `Gestrichen: um ${pending.to} halten?` : `${seatName(pending.seat!)} bietet ${pending.to} – haltet ihr?`}
        </p>
        <p className="prompt-sub">Geht ihr, bekommen die anderen {fallback}.</p>
        <div className="btn-row">
          <button className="btn btn-gold" type="button" disabled={locked} onClick={() => onAct({ type: 'hold' })}>
            Halten · {pending.to}
          </button>
          <button className="btn btn-ghost" type="button" disabled={locked} onClick={() => onAct({ type: 'fold' })}>
            Gehen
          </button>
        </div>
      </div>
    );
  }
  if (pending) {
    const decider = pending.decider ?? null;
    return (
      <p className="prompt prompt-quiet">
        {decider !== null ? `${seatName(decider)} ${decider === view.mySeat ? 'entscheidest' : 'entscheidet'}: um ${pending.to} halten?` : pending.team === view.myTeam ? `Haltet sie ${pending.to}?` : `Warten, ob gehalten wird…`}
      </p>
    );
  }

  const myTurn = legal.cards.length > 0;
  return (
    <div className="action-block">
      <p className={myTurn ? 'prompt prompt-me' : 'prompt prompt-quiet'}>{myTurn ? 'Du bist dran' : `${seatName(round.turn)} ist dran…`}</p>
      {deferred && deferred.decider === view.mySeat ? (
        <p className="prompt-sub">Gestrichen: es geht um {deferred.to} – du entscheidest, wenn du dran bist.</p>
      ) : deferred && deferred.decider !== null && deferred.decider !== undefined ? (
        <p className="prompt-sub">
          Gestrichen: {seatName(deferred.decider)} entscheidet beim ersten Zug, ob um {deferred.to} gehalten wird.
        </p>
      ) : null}
      {myBid ? <p className="prompt-sub prompt-bid">{myBid.open ? `Du bietest ${myBid.to} – wartet auf Antwort` : `Du hast ${myBid.to} geboten`}</p> : null}
      {legal.canBid ? (
        <div className="btn-row">
          <button className="btn btn-gold btn-small" type="button" disabled={locked} onClick={() => onAct({ type: 'bid' })}>
            Bieten · {round.stake + 1}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The round result lies on the felt (no popup): it continues by itself, a tap continues at once. */
function RoundResult({ view, summary, onContinue }: { view: PlayerView; summary: RoundSummary; onContinue: () => void }) {
  const won = summary.winner === view.myTeam;
  const rechter = summary.schlag && summary.trumpf ? rechterOf(summary.schlag, summary.trumpf) : null;
  const guter = summary.schlag && summary.trumpf ? guterOf(summary.schlag, summary.trumpf) : null;
  const mine = view.myTeam;
  const before = summary.scoresAfter[mine] - (summary.winner === mine ? summary.points : 0);
  const struckNow = summary.scoresAfter[mine] >= view.targetScore - 2 && before < view.targetScore - 2;
  const nextDealer = (summary.dealer + 1) % 4;
  return (
    <button type="button" className={`round-result ${won ? 'round-won' : 'round-lost'}`} onClick={onContinue} aria-label="Weiter">
      <span className="round-eyebrow">
        Runde {summary.number} · {reasonText(summary, mine)}
      </span>
      <strong className="round-headline">{won ? `Ihr macht ${summary.points}!` : `Gegner machen ${summary.points}`}</strong>
      {rechter && summary.schlag && summary.trumpf ? (
        <span className="round-reveal">
          {guter ? <PlayingCard card={guter} size="xs" title={`Guter: ${cardName(guter)}`} /> : null}
          <PlayingCard card={rechter} size="xs" title={`Rechter: ${cardName(rechter)}`} highlight="winner" />
          <span>
            {RANK_NAME[summary.schlag]} · {SUIT_LABEL[summary.trumpf]}
          </span>
        </span>
      ) : null}
      <span className="round-score">
        {summary.scoresAfter[mine]} : {summary.scoresAfter[other(mine)]}
      </span>
      {struckNow ? <span className="round-note">Ihr seid gestrichen – ab jetzt kein Bieten mehr.</span> : null}
      <span className="round-next">Weiter – {nextDealer === view.mySeat ? 'du gibst' : `${view.seats[nextDealer].name} gibt`}</span>
      <span className="round-timer" aria-hidden="true" />
    </button>
  );
}

function GameOverOverlay({
  view,
  practice,
  rematchCode,
  busy,
  onRematch,
}: {
  view: PlayerView;
  practice: boolean;
  rematchCode: string | null;
  busy: boolean;
  onRematch: () => void;
}) {
  const won = view.winner === view.myTeam;
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Spielende">
      <div className="overlay-card">
        <span className="overlay-eyebrow">Spiel aus · {view.history.length} Runden</span>
        <h2>{won ? 'Gewonnen!' : 'Verloren.'}</h2>
        <div className="slate slate-wide">
          <div className="slate-team">
            <span>Ihr</span>
            <strong>{view.scores[view.myTeam]}</strong>
          </div>
          <span className="slate-target">auf {view.targetScore}</span>
          <div className="slate-team">
            <span>Gegner</span>
            <strong>{view.scores[other(view.myTeam)]}</strong>
          </div>
        </div>
        <button className="btn btn-gold btn-wide" type="button" disabled={busy} onClick={onRematch}>
          {practice ? 'Nochmal' : rematchCode ? `Zur Revanche (${rematchCode})` : 'Revanche'}
        </button>
        {!practice ? (
          <div className="btn-row btn-row-center">
            <Link className="btn btn-ghost" to="/stammtisch">
              Am Stammtisch posten
            </Link>
            <Link className="btn btn-ghost" to="/statistik">
              Statistik
            </Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function rulesLine(view: PlayerView): string {
  return [
    view.options.blind ? 'Blindwatten' : 'Offen gespielt',
    view.options.weli === 'trumpf' ? 'Weli = kleinster Trumpf' : 'Weli = kleinster Schell',
    view.options.gestrichenRule === 'vier' ? 'Gestrichen: automatisch Vier' : 'Gestrichen: Hausregel',
  ].join(' · ');
}

function TableMenu({
  view,
  practice,
  online,
  busy,
  onClose,
  onTakeover,
  onLeave,
  onAct,
  extra,
}: {
  view: PlayerView;
  practice: boolean;
  online: Set<string>;
  busy: boolean;
  onClose: () => void;
  onTakeover: (seat: number) => void;
  onLeave?: () => void;
  onAct: (action: Action) => void;
  extra?: React.ReactNode;
}) {
  const round = view.round;
  const me = view.mySeat;
  const mine = view.myTeam;
  const rows = view.history.slice().reverse();
  const gameOver = view.gamePhase === 'game_over';
  return (
    <>
      <button className="drawer-backdrop" type="button" aria-label="Menü schließen" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Tisch-Menü">
        <div className="drawer-head">
          <h2>Tisch</h2>
          <button className="btn btn-ghost btn-small" type="button" onClick={onClose}>
            Schließen
          </button>
        </div>

        <section>
          <h3>Diese Runde</h3>
          <p className="drawer-text">
            {round.dealer === me ? 'Du gibst' : `${view.seats[round.dealer].name} gibt`} · Schlag sagt{' '}
            {round.schlagSeat === me ? 'du' : view.seats[round.schlagSeat].name} · Trumpf sagt{' '}
            {round.trumpfSeat === me ? 'du' : view.seats[round.trumpfSeat].name}
          </p>
          {round.trickWinners.length > 0 ? (
            <p className="drawer-text">
              Stiche: {round.trickWinners.map((seat, i) => `${i + 1}. ${seat === me ? 'du' : view.seats[seat].name}`).join(' · ')}
            </p>
          ) : null}
          {(round.bids ?? []).length > 0 ? (
            <p className="drawer-text">
              Gebote:{' '}
              {(round.bids ?? [])
                .map((bid) => `${bid.auto ? 'gestrichen' : bid.seat === me ? 'du' : view.seats[bid.seat!].name} ${bid.to}${bid.accepted === true ? ' (gehalten)' : bid.accepted === false ? ' (gegangen)' : ''}`)
                .join(' · ')}
            </p>
          ) : null}
          {round.peeks.length > 0 ? (
            <div className="drawer-cards">
              <span className="drawer-text">Beim {round.dealer === me ? 'Geben' : 'Abheben'} gesehen:</span>
              {round.peeks.map((card) => (
                <PlayingCard key={cardId(card)} card={card} size="xs" />
              ))}
            </div>
          ) : null}
          <p className="drawer-text drawer-rules">{rulesLine(view)}</p>
        </section>

        <section>
          <h3>Wattblock</h3>
          {rows.length === 0 ? <p className="drawer-text">Noch keine Runde gespielt.</p> : null}
          <ol className="chalk-log">
            {rows.map((r) => (
              <li key={r.number}>
                <span>{r.number}.</span>
                <span>
                  {r.winner === mine ? 'Ihr' : 'Gegner'} +{r.points}
                  {r.schlag && r.trumpf ? (
                    <small>
                      {' '}
                      {RANK_NAME[r.schlag]}/{SUIT_LABEL[r.trumpf]}
                    </small>
                  ) : null}
                </span>
                <strong>
                  {r.scoresAfter[mine]}:{r.scoresAfter[other(mine)]}
                </strong>
              </li>
            ))}
          </ol>
        </section>

        {!gameOver ? (
          <section>
            <h3>Optionen</h3>
            <div className="drawer-actions">
              {!practice &&
                view.seats.map((info, seat) =>
                  seat !== me && info.userId && !info.isBot ? (
                    <button
                      key={seat}
                      className="btn btn-ghost btn-small"
                      type="button"
                      disabled={busy}
                      onClick={() => window.confirm(`Bot für ${info.name} spielen lassen?`) && onTakeover(seat)}
                    >
                      Bot für {info.name} {online.has(info.userId) ? '' : '(offline)'}
                    </button>
                  ) : null,
                )}
              {!practice && onLeave && !view.seats[me].isBot ? (
                <button
                  className="btn btn-ghost btn-small"
                  type="button"
                  disabled={busy}
                  onClick={() => window.confirm('Aufstehen? Ein Bot spielt für dich weiter, du kannst jederzeit zurück.') && onLeave()}
                >
                  Aufstehen (Bot spielt weiter)
                </button>
              ) : null}
              {round.phase === 'play' ? (
                <button
                  className="btn btn-ghost btn-small btn-danger"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`Diese Runde aufgeben? Die Gegner bekommen ${round.stake} Punkte.`)) {
                      onAct({ type: 'give_up' });
                      onClose();
                    }
                  }}
                >
                  Runde aufgeben
                </button>
              ) : null}
              {extra}
            </div>
            {!practice ? <p className="drawer-text">Ein Bot kann einspringen, wenn der Tisch über 45 Sekunden auf jemanden wartet.</p> : null}
          </section>
        ) : extra ? (
          <section>
            <div className="drawer-actions">{extra}</div>
          </section>
        ) : null}

        <Link className="drawer-link" to="/regeln" onClick={onClose}>
          Regeln nachlesen
        </Link>
        <Link className="drawer-link" to="/">
          Zur Übersicht
        </Link>
      </aside>
    </>
  );
}
