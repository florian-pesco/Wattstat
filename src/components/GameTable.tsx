import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CardBack, PlayingCard } from './PlayingCard';
import { useTablePacing } from './tablePacing';
import { cardId, cardName, cardRole, guterOf, RANK_NAME, rankValue, rechterOf, SUIT_LABEL, SUITS } from '../engine/cards.ts';
import type { Action, Card, PlayerView, Rank, RoundSummary, Seat, Suit, Team, TrickCard } from '../engine/types.ts';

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

type Position = 'bottom' | 'left' | 'top' | 'right';

/** Play order is clockwise: the next seat sits to my left. */
function positionOf(seat: number, mySeat: number): Position {
  return (['bottom', 'left', 'top', 'right'] as Position[])[(seat - mySeat + 4) % 4];
}

function sortHand(hand: Card[], schlag: Rank | null, trumpf: Suit | null): Card[] {
  const weight = (card: Card) => {
    if (schlag && trumpf) {
      const role = cardRole(card, schlag, trumpf);
      const roleWeight = { guter: 500, rechter: 400, blinder: 300, trumpf: 200, plain: 0 }[role];
      if (roleWeight >= 200) return roleWeight + rankValue(card.rank);
    }
    return SUITS.indexOf(card.suit) * 20 + rankValue(card.rank);
  };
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
  const { stage, bubbles, banner, busy: replaying, dismissRound } = useTablePacing(view);
  const [menuOpen, setMenuOpen] = useState(false);

  const gameOver = view.gamePhase === 'game_over';
  const locked = busy || replaying;
  const pending = round.pendingBid;
  const knows = round.knowsAnnouncement;
  const hand = useMemo(() => sortHand(round.hand, round.schlag, round.trumpf), [round.hand, round.schlag, round.trumpf]);
  const legalIds = new Set(legal.cards.map(cardId));
  const canPlay = !locked && legal.cards.length > 0;
  const pickSchlag = !locked && legal.schlagOptions.length > 0;
  const pickTrumpf = !locked && legal.trumpfOptions.length > 0;
  const scores = stage.scores ?? view.scores;
  const tricksWon = stage.tricksWon ?? round.tricksWon;
  const shownTrick: TrickCard[] = stage.trick ?? round.current.cards;
  const seatName = (seat: number) => (seat === me ? 'Du' : view.seats[seat].name);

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
    if (round.phase === 'play' && !pending) return round.turn;
    return null;
  })();

  function handCardClick(card: Card) {
    if (pickSchlag) return onAct({ type: 'schlag', rank: card.rank });
    if (pickTrumpf) return onAct({ type: 'trumpf', suit: card.suit });
    if (canPlay && legalIds.has(cardId(card))) return onAct({ type: 'play', card });
    return undefined;
  }

  return (
    <section className="stube" aria-label="Spieltisch">
      <header className="stube-top">
        <Slate view={view} scores={scores} />
        <div className={round.stake > 2 ? 'stake stake-hot' : 'stake'} aria-label={`Es geht um ${round.stake}`}>
          <span className="stake-coin">{round.stake}</span>
          <span className="stake-label">Es geht um</span>
        </div>
        <button type="button" className="menu-button" aria-label="Tisch-Menü" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
      </header>

      <div className="felt-wrap">
        <div className="felt" />

        {([1, 2, 3] as const).map((offset) => {
          const seat = ((me + offset) % 4) as Seat;
          const info = view.seats[seat];
          const position = positionOf(seat, me);
          const offline = !practice && info.userId && !info.isBot && !online.has(info.userId);
          const bubble = bubbles[seat];
          return (
            <div key={seat} className={`seat seat-${position} ${activeSeat === seat ? 'seat-active' : ''} ${offline ? 'seat-offline' : ''}`}>
              {bubble ? (
                <span key={bubble.id} className={bubble.hot ? 'bubble bubble-hot' : 'bubble'} role="status">
                  {bubble.text}
                </span>
              ) : null}
              <div className="seat-backs" aria-label={`${info.cardCount} Karten`}>
                {Array.from({ length: info.cardCount }).map((_, i) => (
                  <CardBack key={i} style={{ transform: `rotate(${fan(i, info.cardCount, 8)}deg)` }} />
                ))}
              </div>
              <span className="seat-name">
                {round.dealer === seat ? <span className="dealer-chip" title="Gibt">G</span> : null}
                {info.name}
                {offline ? <span className="seat-note"> · offline</span> : null}
              </span>
            </div>
          );
        })}

        <div className={`trick ${stage.collecting && stage.winner !== null ? `trick-collect-${positionOf(stage.winner, me)}` : ''}`} aria-live="polite">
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

        {banner ? (
          <span key={banner.id} className={banner.hot ? 'banner banner-hot' : 'banner'} role="status">
            {banner.text}
          </span>
        ) : null}

        <div className="pips" aria-label={`Stiche: ihr ${tricksWon[myTeam]}, Gegner ${tricksWon[other(myTeam)]}`}>
          <span className="pips-team">
            Ihr <Pips count={tricksWon[myTeam]} mine />
          </span>
          <span className="pips-team">
            <Pips count={tricksWon[other(myTeam)]} /> Gegner
          </span>
        </div>

        {!replaying && round.openTricks.length > 0 ? (
          <div className="open-trick" aria-label="Erster Stich liegt offen">
            <span>1. Stich</span>
            <div>
              {round.openTricks[0].cards.map(({ card, seat }) => (
                <PlayingCard key={cardId(card)} card={card} size="xs" highlight={round.openTricks[0].winner === seat ? 'winner' : null} />
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div className="stube-bottom">
        <Knowledge view={view} />

        <div className={`hand ${activeSeat === me ? 'hand-active' : ''}`} aria-label="Deine Karten">
          {round.dealer === me ? <span className="dealer-chip dealer-chip-me" title="Du gibst">G</span> : null}
          {hand.map((card, i) => {
            const playable = canPlay && legalIds.has(cardId(card));
            const picking = pickSchlag || pickTrumpf;
            const clickable = picking || playable;
            const special = knows && round.schlag && round.trumpf && cardRole(card, round.schlag, round.trumpf) !== 'plain' && cardRole(card, round.schlag, round.trumpf) !== 'trumpf';
            const dim = canPlay && !playable;
            return (
              <PlayingCard
                key={cardId(card)}
                card={card}
                size="lg"
                className="hand-card"
                style={{ ['--fan' as string]: `${fan(i, hand.length, 4)}deg`, ['--lift' as string]: `${Math.abs(fan(i, hand.length, 6))}px` }}
                onClick={clickable ? () => handCardClick(card) : undefined}
                disabled={locked}
                highlight={playable || picking ? 'playable' : dim ? 'dim' : special ? 'special' : null}
              />
            );
          })}
        </div>

        <div className="actions">
          <ActionPanel view={view} locked={locked} replaying={replaying} seatName={seatName} onAct={onAct} />
          {error ? <p className="table-error">{error}</p> : null}
          {view.seats[me].isBot && !gameOver && !practice ? (
            <button className="btn btn-gold" type="button" disabled={busy} onClick={onReclaim}>
              Wieder selbst spielen
            </button>
          ) : null}
        </div>
      </div>

      {stage.round ? <RoundOverlay view={view} summary={stage.round} onContinue={dismissRound} /> : null}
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

function Pips({ count, mine = false }: { count: number; mine?: boolean }) {
  return (
    <span className="pip-row">
      {[0, 1, 2].map((i) => (
        <i key={i} className={i < count ? (mine ? 'pip pip-mine' : 'pip pip-theirs') : 'pip'} />
      ))}
    </span>
  );
}

function Slate({ view, scores }: { view: PlayerView; scores: Record<Team, number> }) {
  const mine = view.myTeam;
  return (
    <div className="slate" aria-label={`Stand ${scores[mine]} zu ${scores[other(mine)]}, gespielt auf ${view.targetScore}`}>
      <div className={view.round.gestrichen[mine] ? 'slate-team gestrichen' : 'slate-team'}>
        <span>Ihr</span>
        <strong>{scores[mine]}</strong>
      </div>
      <i className="slate-rule" />
      <div className={view.round.gestrichen[other(mine)] ? 'slate-team gestrichen' : 'slate-team'}>
        <span>Gegner</span>
        <strong>{scores[other(mine)]}</strong>
      </div>
      <span className="slate-target">auf {view.targetScore}</span>
    </div>
  );
}

/** What you know about this round: the announcement (if you may know it) or that you play blind. */
function Knowledge({ view }: { view: PlayerView }) {
  const round = view.round;
  const [showPeeks, setShowPeeks] = useState(false);
  if (round.phase === 'schlag' && !round.schlag) {
    return <div className="knowledge knowledge-empty" />;
  }
  if (round.knowsAnnouncement && round.schlag) {
    const rechter = round.trumpf ? rechterOf(round.schlag, round.trumpf) : null;
    const guter = round.trumpf ? guterOf(round.schlag, round.trumpf) : null;
    const partner = view.options.blind
      ? round.schlagSeat === view.mySeat
        ? view.seats[round.trumpfSeat].name
        : view.seats[round.schlagSeat].name
      : null;
    return (
      <div className="knowledge">
        {rechter ? <PlayingCard card={rechter} size="xs" title={`Rechter: ${cardName(rechter)}`} /> : null}
        <div>
          <span className="knowledge-label">{partner ? `Nur du & ${partner} wisst` : 'Angesagt'}</span>
          <strong>
            {RANK_NAME[round.schlag]} · {round.trumpf ? SUIT_LABEL[round.trumpf] : '…'}
          </strong>
          {guter ? <span className="knowledge-sub">Guter: {cardName(guter)}</span> : null}
        </div>
      </div>
    );
  }
  return (
    <div className="knowledge">
      <div>
        <span className="knowledge-label">Du bist blind</span>
        <strong>Schau, wer was sticht.</strong>
        {round.peeks.length > 0 ? (
          <button type="button" className="link-button" onClick={() => setShowPeeks((s) => !s)}>
            {showPeeks ? 'ausblenden' : 'beim Abheben gesehen'}
          </button>
        ) : null}
        {showPeeks ? (
          <div className="peeks">
            {round.peeks.map((card) => (
              <PlayingCard key={cardId(card)} card={card} size="xs" />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ActionPanel({
  view,
  locked,
  replaying,
  seatName,
  onAct,
}: {
  view: PlayerView;
  locked: boolean;
  replaying: boolean;
  seatName: (seat: number) => string;
  onAct: (action: Action) => void;
}) {
  const round = view.round;
  const legal = view.legal;
  const pending = round.pendingBid;
  if (view.gamePhase === 'game_over') return null;
  if (replaying) {
    return (
      <p className="prompt prompt-quiet" aria-hidden="true">
        {'\u00a0'}
      </p>
    );
  }

  if (round.schoenere) {
    if (legal.canAnswerSchoenere) {
      return (
        <div className="action-block">
          <p className="prompt">{seatName(round.schoenere.by)} will eine Schönere</p>
          <p className="prompt-sub">Ja heißt: ihr beide werft eure Karten zurück und bekommt fünf neue.</p>
          <div className="btn-row">
            <button className="btn btn-green" type="button" disabled={locked} onClick={() => onAct({ type: 'schoenere_accept' })}>
              Ja, neue Karten
            </button>
            <button className="btn btn-ghost" type="button" disabled={locked} onClick={() => onAct({ type: 'schoenere_decline' })}>
              Nein, behalten
            </button>
          </div>
        </div>
      );
    }
    return <p className="prompt">{round.schoenere.by === view.mySeat ? `Du fragst ${seatName(round.schoenere.to)} um eine Schönere…` : `${seatName(round.schoenere.by)} fragt um eine Schönere…`}</p>;
  }

  const schoenereButton = legal.canSchoenere ? (
    <button className="btn btn-ghost" type="button" disabled={locked} onClick={() => onAct({ type: 'schoenere' })} title="Neue Karten für beide Ansager verlangen">
      Schönere?
    </button>
  ) : null;

  if (legal.schlagOptions.length > 0) {
    return (
      <div className="action-block">
        <p className="prompt">Sag den Schlag an</p>
        <p className="prompt-sub">Tipp eine Karte: ihr Wert wird der Schlag.</p>
        <div className="btn-row">{schoenereButton}</div>
      </div>
    );
  }
  if (legal.trumpfOptions.length > 0) {
    return (
      <div className="action-block">
        <p className="prompt">Schlag ist {round.schlag ? RANK_NAME[round.schlag] : '?'} – sag Trumpf an</p>
        <p className="prompt-sub">Tipp eine Karte: ihre Farbe wird Trumpf.</p>
        <div className="btn-row">{schoenereButton}</div>
      </div>
    );
  }
  if (round.phase === 'schlag') return <p className="prompt prompt-quiet">{seatName(round.schlagSeat)} sagt den Schlag an…</p>;
  if (round.phase === 'trumpf') return <p className="prompt prompt-quiet">{seatName(round.trumpfSeat)} sagt den Trumpf an…</p>;

  if (pending && legal.canRespond) {
    return (
      <div className="action-block">
        <p className="prompt prompt-hot">{pending.auto ? `Gestrichen: es geht um ${pending.to}` : `${seatName(pending.seat!)} bietet ${pending.to}`} – haltet ihr?</p>
        <p className="prompt-sub">Geht ihr, bekommen die anderen {round.stake}.</p>
        <div className="btn-row">
          <button className="btn btn-gold" type="button" disabled={locked} onClick={() => onAct({ type: 'hold' })}>
            Halten
          </button>
          <button className="btn btn-ghost" type="button" disabled={locked} onClick={() => onAct({ type: 'fold' })}>
            Gehen
          </button>
        </div>
      </div>
    );
  }
  if (pending) return <p className="prompt prompt-quiet">Warten, ob gehalten wird…</p>;

  const myTurn = legal.cards.length > 0;
  return (
    <div className="action-block">
      <p className={myTurn ? 'prompt' : 'prompt prompt-quiet'}>{myTurn ? 'Du bist dran' : `${seatName(round.turn)} ist dran…`}</p>
      {legal.canBid ? (
        <div className="btn-row">
          <button className="btn btn-gold" type="button" disabled={locked} onClick={() => onAct({ type: 'bid' })}>
            Bieten · {round.stake + 1}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function RoundOverlay({ view, summary, onContinue }: { view: PlayerView; summary: RoundSummary; onContinue: () => void }) {
  const won = summary.winner === view.myTeam;
  const rechter = summary.schlag && summary.trumpf ? rechterOf(summary.schlag, summary.trumpf) : null;
  const guter = summary.schlag && summary.trumpf ? guterOf(summary.schlag, summary.trumpf) : null;
  const mine = view.myTeam;
  const before = { A: summary.scoresAfter.A - (summary.winner === 'A' ? summary.points : 0), B: summary.scoresAfter.B - (summary.winner === 'B' ? summary.points : 0) };
  const struckNow = summary.scoresAfter[mine] >= view.targetScore - 2 && before[mine] < view.targetScore - 2;
  const nextDealer = (summary.dealer + 1) % 4;
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Rundenende">
      <div className="overlay-card">
        <span className="overlay-eyebrow">
          Runde {summary.number} · {reasonText(summary, mine)}
        </span>
        <h2>{won ? `Ihr macht ${summary.points}!` : `Die Gegner machen ${summary.points}.`}</h2>
        {rechter && summary.schlag && summary.trumpf ? (
          <div className="reveal">
            <span className="reveal-label">Angesagt war</span>
            <div className="reveal-cards">
              {guter ? (
                <figure>
                  <PlayingCard card={guter} size="md" className="reveal-side" />
                  <figcaption>Guter</figcaption>
                </figure>
              ) : null}
              <figure>
                <PlayingCard card={rechter} size="lg" highlight="winner" />
                <figcaption>Rechter</figcaption>
              </figure>
            </div>
            <strong className="reveal-text">
              Schlag {RANK_NAME[summary.schlag]} · Trumpf {SUIT_LABEL[summary.trumpf]}
            </strong>
          </div>
        ) : null}
        <div className="slate slate-wide">
          <div className="slate-team">
            <span>Ihr</span>
            <strong>{summary.scoresAfter[mine]}</strong>
            <em>{summary.winner === mine ? `+${summary.points}` : ' '}</em>
          </div>
          <span className="slate-target">auf {view.targetScore}</span>
          <div className="slate-team">
            <span>Gegner</span>
            <strong>{summary.scoresAfter[other(mine)]}</strong>
            <em>{summary.winner !== mine ? `+${summary.points}` : ' '}</em>
          </div>
        </div>
        {struckNow ? <p className="overlay-note">Ihr seid gestrichen – ab jetzt kein Bieten mehr.</p> : null}
        <button className="btn btn-gold btn-wide" type="button" onClick={onContinue} autoFocus>
          Weiter – {nextDealer === view.mySeat ? 'du gibst' : `${view.seats[nextDealer].name} gibt`}
        </button>
      </div>
    </div>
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
            {round.dealer === me ? 'Du gibst' : `${view.seats[round.dealer].name} gibt`} ·{' '}
            Schlag sagt {round.schlagSeat === me ? 'du' : view.seats[round.schlagSeat].name} · Trumpf sagt{' '}
            {round.trumpfSeat === me ? 'du' : view.seats[round.trumpfSeat].name}
          </p>
          {round.trickWinners.length > 0 ? (
            <p className="drawer-text">
              Stiche: {round.trickWinners.map((seat, i) => `${i + 1}. ${seat === me ? 'du' : view.seats[seat].name}`).join(' · ')}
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
                  {r.schlag && r.trumpf ? <small> {RANK_NAME[r.schlag]}/{SUIT_LABEL[r.trumpf]}</small> : null}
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
