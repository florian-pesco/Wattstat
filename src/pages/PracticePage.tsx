import { useEffect, useMemo, useState } from 'react';
import { GameTable } from '../components/GameTable';
import { applyAction, botAction, EngineError, newMatchState, nextBotActor, projectView } from '../engine/index.ts';
import { DEFAULT_OPTIONS } from '../engine/rules.ts';
import type { Action, MatchState } from '../engine/types.ts';

const STORAGE_KEY = 'wattstat.practice.v1';
/** Pause before each bot decision. The table additionally paces cards, tricks and calls for display. */
const BOT_DELAY_MS = 1500;

function newPracticeGame(blind: boolean, targetScore: 11 | 15 | 18, weli: 'schell' | 'trumpf'): MatchState {
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  return newMatchState({
    targetScore,
    seed,
    firstDealer: seed % 4,
    options: { ...DEFAULT_OPTIONS, blind, weli },
    seats: [
      { name: 'Du', isBot: false, userId: null },
      { name: 'Sepp (Bot)', isBot: true, userId: null },
      { name: 'Moidl (Bot)', isBot: true, userId: null },
      { name: 'Luis (Bot)', isBot: true, userId: null },
    ],
  }).state;
}

function loadSaved(): MatchState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as MatchState) : null;
  } catch {
    return null;
  }
}

/** Offline game against three bots, running the same engine as the server – no account needed. */
export function PracticePage() {
  const [state, setState] = useState<MatchState | null>(() => loadSaved());
  const [blind, setBlind] = useState(false);
  const [weli, setWeli] = useState<'schell' | 'trumpf'>('schell');
  const [target, setTarget] = useState<11 | 15 | 18>(11);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (state) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }, [state]);

  // Bots play one step at a time so you can follow what happens.
  useEffect(() => {
    if (!state) return undefined;
    const seat = nextBotActor(state);
    if (seat === null) return undefined;
    const handle = window.setTimeout(() => {
      setState((current) => {
        if (!current || nextBotActor(current) !== seat) return current;
        return applyAction(current, seat, botAction(current, seat)).state;
      });
    }, BOT_DELAY_MS);
    return () => window.clearTimeout(handle);
  }, [state]);

  const view = useMemo(() => (state ? projectView(state, 0) : null), [state]);

  function act(action: Action) {
    if (!state) return;
    try {
      setState(applyAction(state, 0, action).state);
      setError(null);
    } catch (e) {
      setError(e instanceof EngineError ? e.message : 'Das geht nicht.');
    }
  }

  function start() {
    setError(null);
    setState(newPracticeGame(blind, target, weli));
  }

  if (!state || !view) {
    return (
      <section className="page stack">
        <div className="panel stack">
          <div className="section-heading compact">
            <h2>Üben gegen Bots</h2>
            <p>Du und Moidl gegen Sepp und Luis. Läuft komplett im Browser, ohne Konto, zählt nicht für die Statistik.</p>
          </div>
          <div className="segmented" role="radiogroup" aria-label="Zielpunkte">
            {([11, 15, 18] as const).map((option) => (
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
          <label className="check-row">
            <input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} />
            <span>
              <strong>Blindwatten</strong> – als Blinder siehst du Schlag und Trumpf nicht. Zum Lernen lieber offen spielen.
            </span>
          </label>
          <label className="field">
            <span>Weli</span>
            <select value={weli} onChange={(e) => setWeli(e.target.value as 'schell' | 'trumpf')}>
              <option value="schell">Kleinster Schell</option>
              <option value="trumpf">Kleinster Trumpf</option>
            </select>
          </label>
          <button className="primary-button" type="button" onClick={start}>
            Austeilen
          </button>
        </div>
      </section>
    );
  }

  return (
    <GameTable
      view={view}
      matchId="practice"
      rematchCode={null}
      online={new Set()}
      busy={false}
      error={error}
      onAct={act}
      onTakeover={() => undefined}
      onReclaim={() => undefined}
      onRematch={() => setState(newPracticeGame(state.options.blind, state.targetScore, state.options.weli ?? 'schell'))}
      practice
      menuExtra={
        <button
          className="btn btn-ghost btn-small"
          type="button"
          onClick={() => {
            if (state.phase === 'game_over' || window.confirm('Übungsspiel abbrechen?')) {
              window.localStorage.removeItem(STORAGE_KEY);
              setState(null);
            }
          }}
        >
          Neues Übungsspiel
        </button>
      }
    />
  );
}
