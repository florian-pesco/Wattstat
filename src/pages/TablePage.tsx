import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AuthPanel } from '../components/AuthPanel';
import { GameTable } from '../components/GameTable';
import { fetchMyView, fetchSeats, fetchTableByCode, matchApi } from '../lib/matchApi';
import type { MatchRow, SeatRow } from '../lib/matchApi';
import { useSessionState } from '../lib/session';
import { supabase } from '../lib/supabase';
import type { PlayerView } from '../engine/types.ts';

interface TablePageProps {
  onGameRecorded: () => void;
}

const TEAM_LABEL = ['Team 1', 'Team 2'];

export function TablePage({ onGameRecorded }: TablePageProps) {
  const { code = '' } = useParams();
  const { session, authLoading } = useSessionState();
  const userId = session?.user.id ?? null;
  const navigate = useNavigate();

  const [match, setMatch] = useState<MatchRow | null | undefined>(undefined);
  const [seats, setSeats] = useState<SeatRow[]>([]);
  const [view, setView] = useState<PlayerView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState<Set<string>>(new Set());
  const recordedRef = useRef(false);

  const matchId = match?.id ?? null;

  const refresh = useCallback(async () => {
    if (!userId) return; // tables are only readable when signed in; the page shows the login panel meanwhile
    try {
      const table = await fetchTableByCode(code);
      const nextMatch = table?.match ?? null;
      setMatch(nextMatch);
      if (!table || !nextMatch) return;
      setSeats(table.seats);
      if (userId && nextMatch.status !== 'lobby') {
        const nextView = await fetchMyView(nextMatch.id, userId);
        setView((current) => (nextView && (!current || nextView.version >= current.version) ? nextView : current));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Tisch konnte nicht geladen werden.');
    }
  }, [code, userId]);

  useEffect(() => {
    setView(null);
    setMatch(undefined);
    recordedRef.current = false;
    refresh();
  }, [refresh]);

  // Realtime: my private view, seat changes, match status. Plus presence to see who is connected.
  useEffect(() => {
    if (!supabase || !matchId || !userId) return;
    const client = supabase;
    const channel = client
      .channel(`table:${matchId}`, { config: { presence: { key: userId } } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'match_views', filter: `user_id=eq.${userId}` }, (payload) => {
        const row = payload.new as { match_id?: string; view?: PlayerView };
        if (row?.match_id === matchId && row.view) {
          setView((current) => (!current || row.view!.version >= current.version ? row.view! : current));
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'match_seats', filter: `match_id=eq.${matchId}` }, () => {
        fetchSeats(matchId).then(setSeats).catch(() => undefined);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'matches', filter: `id=eq.${matchId}` }, (payload) => {
        setMatch(payload.new as MatchRow);
      })
      .on('presence', { event: 'sync' }, () => {
        setOnline(new Set(Object.keys(channel.presenceState())));
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          channel.track({ at: Date.now() });
          // Anything we missed while connecting.
          refresh();
        }
      });

    // Safety net for flaky mobile connections: refetch when the tab comes back and every 20s.
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    const interval = window.setInterval(refresh, 20000);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(interval);
      client.removeChannel(channel);
    };
  }, [matchId, userId, refresh]);

  // When the match flips to playing, fetch the first view.
  useEffect(() => {
    if (match?.status && match.status !== 'lobby' && userId && matchId && !view) {
      fetchMyView(matchId, userId).then((v) => v && setView(v)).catch(() => undefined);
    }
  }, [match?.status, matchId, userId, view]);

  useEffect(() => {
    if (view?.gamePhase === 'game_over' && !recordedRef.current) {
      recordedRef.current = true;
      // The server writes the game into everyone's history; give it a moment, then reload stats.
      window.setTimeout(onGameRecorded, 1500);
    }
  }, [view?.gamePhase, onGameRecorded]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.');
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  if (authLoading) return <p className="muted">Lädt…</p>;

  if (!userId) {
    return (
      <section className="page stack">
        <div className="panel stack">
          <h2>Tisch {code}</h2>
          <AuthPanel intro="Melde dich an, um dich an den Tisch zu setzen." />
        </div>
      </section>
    );
  }

  if (match === undefined) return <p className="muted">Tisch wird gesucht…</p>;

  if (match === null || match.status === 'abandoned') {
    return (
      <section className="page stack">
        <div className="panel empty-state">
          <h2>Tisch {code} gibt es nicht (mehr).</h2>
          <p>
            Code vertippt? <Link to="/">Zurück</Link>
          </p>
        </div>
      </section>
    );
  }

  const mySeat = seats.find((s) => s.user_id === userId) ?? null;
  const isHost = match.host_id === userId;

  if (match.status === 'lobby' || !view) {
    if (match.status !== 'lobby' && mySeat) return <p className="muted">Karten werden verteilt…</p>;
    if (match.status !== 'lobby') {
      return (
        <section className="page stack">
          <div className="panel empty-state">
            <h2>Hier wird schon gespielt.</h2>
            <p>
              {seats.map((s) => s.display_name).join(', ')} · {match.score_a}:{match.score_b}
            </p>
          </div>
        </section>
      );
    }

    return (
      <Lobby
        match={match}
        seats={seats}
        mySeat={mySeat}
        isHost={isHost}
        busy={busy}
        error={error}
        online={online}
        onJoin={(seat) => run(() => matchApi.join(match.code, seat))}
        onMove={(seat) => run(() => matchApi.move(match.id, seat))}
        onAddBot={(seat) => run(() => matchApi.addBot(match.id, seat))}
        onRemove={(seat) => run(() => matchApi.removeSeat(match.id, seat))}
        onLeave={() => run(async () => {
          await matchApi.leave(match.id);
          navigate('/');
        })}
        onStart={() => run(() => matchApi.start(match.id))}
      />
    );
  }

  return (
    <GameTable
      view={view}
      matchId={match.id}
      rematchCode={match.rematch_code}
      online={online}
      busy={busy}
      error={error}
      onAct={(action) => run(() => matchApi.act(match.id, action, view.version))}
      onTakeover={(seat) => run(() => matchApi.botTakeover(match.id, seat))}
      onLeave={() =>
        run(async () => {
          await matchApi.leave(match.id);
          navigate('/');
        })
      }
      onReclaim={() => run(() => matchApi.reclaim(match.id))}
      onRematch={() =>
        run(async () => {
          const result = await matchApi.rematch(match.id);
          navigate(`/tisch/${result.code}`);
        })
      }
    />
  );
}

interface LobbyProps {
  match: MatchRow;
  seats: SeatRow[];
  mySeat: SeatRow | null;
  isHost: boolean;
  busy: boolean;
  error: string | null;
  online: Set<string>;
  onJoin: (seat: number) => void;
  onMove: (seat: number) => void;
  onAddBot: (seat: number) => void;
  onRemove: (seat: number) => void;
  onLeave: () => void;
  onStart: () => void;
}

function Lobby({ match, seats, mySeat, isHost, busy, error, online, onJoin, onMove, onAddBot, onRemove, onLeave, onStart }: LobbyProps) {
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}/tisch/${match.code}`;
  const full = seats.length === 4;

  async function share() {
    const text = `Watten? Setz dich an meinen Tisch: ${link}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Wattstat', text, url: link });
        return;
      } catch {
        // fall through to copy
      }
    }
    await navigator.clipboard?.writeText(link);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  // Seats in play order around the table: 0 & 2 vs 1 & 3.
  const order = [0, 2, 1, 3];
  const options = match.options ?? {};

  return (
    <section className="page stack">
      <div className="panel stack">
        <p className="eyebrow">Tisch · auf {match.target_score}</p>
        <div className="share-row">
          <span className="share-code" aria-label="Tischcode">
            {match.code}
          </span>
          <button className="secondary-button small" type="button" onClick={share}>
            {copied ? 'Link kopiert' : 'Einladen'}
          </button>
        </div>
        <p className="muted small-text">
          {options.blind === false ? 'Offen gespielt' : 'Blindwatten'} ·{' '}
          {options.gestrichenRule === 'vier' ? 'Gestrichen: automatisch Vier' : 'Gestrichen: Hausregel'} ·{' '}
          {options.weli === 'trumpf' ? 'Weli = kleinster Trumpf' : 'Weli = kleinster Schell'}
        </p>
      </div>

      <div className="lobby-seats">
        {order.map((seat) => {
          const row = seats.find((s) => s.seat === seat);
          const teamClass = seat % 2 === 0 ? 'team-a' : 'team-b';
          const isMe = row && mySeat && row.seat === mySeat.seat;
          return (
            <div key={seat} className={`lobby-seat ${teamClass} ${row ? 'filled' : ''}`}>
              <span className="eyebrow">
                {TEAM_LABEL[seat % 2]} · Platz {seat + 1}
              </span>
              <strong>
                {row ? row.display_name : 'frei'}
                {isMe ? ' (du)' : ''}
                {row?.user_id && !row.is_bot ? (online.has(row.user_id) ? ' ●' : ' ○') : ''}
              </strong>
              <div className="row-actions">
                {!row && !mySeat ? (
                  <button className="primary-button small" type="button" disabled={busy} onClick={() => onJoin(seat)}>
                    Hinsetzen
                  </button>
                ) : null}
                {!row && mySeat ? (
                  <button className="secondary-button small" type="button" disabled={busy} onClick={() => onMove(seat)}>
                    Hierher
                  </button>
                ) : null}
                {!row && isHost ? (
                  <button className="ghost-button small" type="button" disabled={busy} onClick={() => onAddBot(seat)}>
                    + Bot
                  </button>
                ) : null}
                {row && isHost && !isMe ? (
                  <button className="ghost-button small" type="button" disabled={busy} onClick={() => onRemove(seat)}>
                    Entfernen
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <p className="muted small-text">Gegenüber sitzt dein Partner: Platz 1 & 3 gegen Platz 2 & 4.</p>

      {error ? <p className="error-text">{error}</p> : null}

      <div className="action-row">
        {isHost ? (
          <button className="primary-button" type="button" disabled={!full || busy} onClick={onStart}>
            {full ? 'Austeilen' : `Noch ${4 - seats.length} Platz frei`}
          </button>
        ) : mySeat ? (
          <p className="muted">Warte, bis der Gastgeber austeilt…</p>
        ) : null}
        {mySeat ? (
          <button className="ghost-button" type="button" disabled={busy} onClick={onLeave}>
            Aufstehen
          </button>
        ) : null}
      </div>
    </section>
  );
}
