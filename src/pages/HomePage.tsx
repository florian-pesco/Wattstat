import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthPanel } from '../components/AuthPanel';
import { PlayingCard } from '../components/PlayingCard';
import type { Card } from '../engine/types.ts';

/** The top of the trump ladder when Unter is Schlag and Eichel is Trumpf: Guter, Rechter, then the Ass. */
const HERO_CARDS: Card[] = [
  { suit: 'eichel', rank: 'A' },
  { suit: 'eichel', rank: 'O' },
  { suit: 'eichel', rank: 'U' },
  { suit: 'laub', rank: 'A' },
];
import { fetchMyActiveMatches, matchApi } from '../lib/matchApi';
import type { MatchRow, SeatRow } from '../lib/matchApi';
import { useSessionState } from '../lib/session';
import { isSupabaseConfigured } from '../lib/supabase';
import { TARGET_SCORE_OPTIONS } from '../lib/gameLogic';

export function HomePage() {
  const { session, authLoading } = useSessionState();
  const navigate = useNavigate();
  const [target, setTarget] = useState<number>(15);
  const [blind, setBlind] = useState(true);
  const [gestrichenRule, setGestrichenRule] = useState<'house' | 'vier'>('house');
  const [weli, setWeli] = useState<'schell' | 'trumpf'>('schell');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<Array<MatchRow & { seats: SeatRow[] }>>([]);

  const userId = session?.user.id ?? null;

  useEffect(() => {
    if (!userId) {
      setActive([]);
      return;
    }
    fetchMyActiveMatches(userId).then(setActive).catch(() => setActive([]));
  }, [userId]);

  async function createTable() {
    setBusy(true);
    setError(null);
    try {
      const result = await matchApi.create(target, { blind, gestrichenRule, weli });
      navigate(`/tisch/${result.code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Tisch konnte nicht erstellt werden.');
    } finally {
      setBusy(false);
    }
  }

  function joinTable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clean = code.trim().toUpperCase();
    if (clean.length < 4) {
      setError('Bitte den Tischcode eingeben.');
      return;
    }
    navigate(`/tisch/${clean}`);
  }

  return (
    <section className="page stack">
      <div className="hero-felt">
        <div className="hero-copy-block">
          <span className="hero-eyebrow">Blindwatten · Salzburger Blatt</span>
          <h2>Watten wie in der Stube.</h2>
          <p>
            Mach einen Tisch auf, schick den Code an deine Leute, und leere Plätze füllt ein Bot. Schlag, Trumpf, Bieten
            und die Schönere sind dabei – oder du schreibst am echten Tisch nur den Wattblock mit.
          </p>
          <div className="btn-row hero-actions">
            <Link className="btn btn-gold" to="/ueben">
              Üben gegen Bots
            </Link>
            <Link className="btn btn-ghost" to="/regeln">
              Regeln
            </Link>
          </div>
        </div>
        <div className="hero-fan" aria-hidden="true">
          {HERO_CARDS.map((card) => (
            <PlayingCard key={`${card.suit}${card.rank}`} card={card} size="lg" className="hero-card-img" />
          ))}
        </div>
      </div>

      {!isSupabaseConfigured ? (
        <div className="panel">
          <p>Online-Spiel ist nicht konfiguriert. Der Wattblock funktioniert trotzdem.</p>
        </div>
      ) : authLoading ? null : !session ? (
        <div className="panel stack">
          <div className="section-heading compact">
            <h2>Online spielen</h2>
          </div>
          <AuthPanel intro="Für Online-Tische brauchst du ein Konto, damit deine Mitspieler dich finden und deine Spiele in der Statistik landen." />
        </div>
      ) : (
        <div className="home-grid">
          <div className="panel stack">
            <div className="section-heading compact">
              <h2>Neuer Tisch</h2>
              <p>Du bekommst einen Code zum Teilen. Leere Plätze füllst du mit Bots.</p>
            </div>
            <div className="segmented" role="radiogroup" aria-label="Zielpunkte">
              {TARGET_SCORE_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={target === option}
                  className={target === option ? 'filter-button active' : 'filter-button'}
                  onClick={() => setTarget(option)}
                >
                  Auf {option}
                </button>
              ))}
            </div>
            <details className="details-toggle">
              <summary>Tischregeln</summary>
              <div className="stack option-stack">
                <label className="check-row">
                  <input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} />
                  <span>
                    <strong>Blindwatten</strong> – nur die Ansager kennen Schlag und Trumpf (Südtiroler Standard). Aus = offen
                    für alle, gut zum Lernen.
                  </span>
                </label>
                <label className="field">
                  <span>Gestrichen-Regel</span>
                  <select value={gestrichenRule} onChange={(e) => setGestrichenRule(e.target.value as 'house' | 'vier')}>
                    <option value="house">Hausregel: 3 bzw. 4 gestrichen (wie im Wattblock)</option>
                    <option value="vier">watten.org: automatisch Vier ab 4 Punkten Vorsprung</option>
                  </select>
                </label>
                <label className="field">
                  <span>Weli</span>
                  <select value={weli} onChange={(e) => setWeli(e.target.value as 'schell' | 'trumpf')}>
                    <option value="schell">Kleinster Schell (normale Schellkarte unter dem 7er)</option>
                    <option value="trumpf">Kleinster Trumpf (zählt in jeder Farbe als Trumpf)</option>
                  </select>
                </label>
              </div>
            </details>
            <button className="primary-button" type="button" onClick={createTable} disabled={busy}>
              {busy ? 'Deckt auf…' : 'Tisch aufmachen'}
            </button>
          </div>

          <form className="panel stack" onSubmit={joinTable}>
            <div className="section-heading compact">
              <h2>Mitspielen</h2>
              <p>Code vom Gastgeber eingeben – oder einfach den geteilten Link öffnen.</p>
            </div>
            <label className="field">
              <span>Tischcode</span>
              <input
                type="text"
                inputMode="text"
                autoCapitalize="characters"
                placeholder="z. B. K7QXM"
                value={code}
                maxLength={8}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </label>
            <button className="secondary-button" type="submit">
              Hinsetzen
            </button>
          </form>
        </div>
      )}

      {error ? <p className="error-text">{error}</p> : null}

      {active.length > 0 ? (
        <div className="panel stack">
          <div className="section-heading compact">
            <h2>Deine offenen Tische</h2>
          </div>
          <ul className="plain-list">
            {active.map((match) => (
              <li key={match.id}>
                <Link className="active-table-row" to={`/tisch/${match.code}`}>
                  <span className="table-code">{match.code}</span>
                  <span>{match.seats.map((s) => s.display_name).join(', ')}</span>
                  <span className="muted">
                    {match.status === 'lobby' ? 'wartet' : `${match.score_a}:${match.score_b} · auf ${match.target_score}`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="home-grid">
        <Link to="/block" className="panel link-card">
          <h3>Wattblock</h3>
          <p>Am echten Tisch spielen und hier nur mitschreiben – auch ohne Konto.</p>
        </Link>
        <Link to="/ueben" className="panel link-card">
          <h3>Üben gegen Bots</h3>
          <p>Allein eine Partie gegen drei Bots – ohne Konto, direkt im Browser.</p>
        </Link>
        <Link to="/regeln" className="panel link-card">
          <h3>Regeln</h3>
          <p>Schlag, Trumpf, Bieten, Gestrichen – kurz erklärt.</p>
        </Link>
      </div>
    </section>
  );
}
