import { NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { NewGamePage } from './pages/NewGamePage';
import { SavedGamesPage } from './pages/SavedGamesPage';
import { StatisticsPage } from './pages/StatisticsPage';
import { HomePage } from './pages/HomePage';
import { TablePage } from './pages/TablePage';
import { StammtischPage } from './pages/StammtischPage';
import { RulesPage } from './pages/RulesPage';
import { PracticePage } from './pages/PracticePage';
import { PasswordResetPage } from './pages/PasswordResetPage';
import { AuthPanel } from './components/AuthPanel';
import {
  deleteRemoteGame,
  loadLocalGames,
  loadOrCreateRemoteProfile,
  loadRemoteGames,
  saveLocalGames,
  saveRemoteGame,
} from './lib/gameRepository';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { SessionContext } from './lib/session';
import type { Game, UserProfile } from './types';

function App() {
  const navigate = useNavigate();
  const [games, setGames] = useState<Game[]>(() => loadLocalGames());
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured);
  const [gamesLoading, setGamesLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingGame, setEditingGame] = useState<Game | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [gamesRefreshKey, setGamesRefreshKey] = useState(0);

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }

    let active = true;
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) {
        return;
      }
      if (error) {
        setLoadError(error.message);
      }
      setSession(data.session ?? null);
      setAuthLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      // Only react to real identity changes; token refreshes would otherwise refetch everything.
      setSession((current) => (current?.user.id === nextSession?.user.id && current?.access_token ? current : nextSession));
      setAuthLoading(false);
      if (nextSession) {
        setAuthOpen(false);
      }
      // Came in through a "Passwort vergessen" link: let them choose the new password right away.
      if (event === 'PASSWORD_RECOVERY') {
        navigate('/passwort-neu');
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user.id ?? null;

  useEffect(() => {
    if (!isSupabaseConfigured) {
      return;
    }

    if (!session) {
      setProfile(null);
      setGames(loadLocalGames());
      return;
    }

    let cancelled = false;
    const currentSession = session;

    async function fetchRemoteState() {
      setGamesLoading(true);
      setLoadError(null);
      try {
        const [remoteProfile, remoteGames] = await Promise.all([
          loadOrCreateRemoteProfile(currentSession),
          loadRemoteGames(currentSession),
        ]);
        if (!cancelled) {
          setProfile(remoteProfile);
          setGames(remoteGames);
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : 'Daten konnten nicht geladen werden.');
        }
      } finally {
        if (!cancelled) {
          setGamesLoading(false);
        }
      }
    }

    fetchRemoteState();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, gamesRefreshKey]);

  async function handleSaveGame(game: Game) {
    if (!isSupabaseConfigured || !session) {
      setGames((current) => {
        const nextGames = [game, ...current.filter((g) => g.id !== game.id)].sort(
          (left, right) => new Date(right.playedAt).getTime() - new Date(left.playedAt).getTime(),
        );
        saveLocalGames(nextGames);
        return nextGames;
      });
      setEditingGame(null);
      return;
    }

    const savedGame = await saveRemoteGame(session, game);
    setGames((current) =>
      [savedGame, ...current.filter((g) => g.id !== savedGame.id)].sort(
        (left, right) => new Date(right.playedAt).getTime() - new Date(left.playedAt).getTime(),
      ),
    );
    setEditingGame(null);
  }

  async function handleDeleteGame(gameId: string) {
    if (!window.confirm('Dieses Spiel wirklich löschen?')) {
      return;
    }

    if (!isSupabaseConfigured || !session) {
      const nextGames = games.filter((game) => game.id !== gameId);
      setGames(nextGames);
      saveLocalGames(nextGames);
    } else {
      await deleteRemoteGame(gameId);
      setGames((current) => current.filter((game) => game.id !== gameId));
    }

    if (editingGame?.id === gameId) {
      setEditingGame(null);
    }
  }

  function handleEditGame(game: Game) {
    setEditingGame(game);
    navigate('/block');
  }

  async function handleSignOut() {
    if (!supabase) {
      return;
    }
    const { error } = await supabase.auth.signOut();
    if (error) {
      setLoadError(error.message);
      return;
    }
    setProfile(null);
    setEditingGame(null);
    setGames(loadLocalGames());
    navigate('/');
  }

  const navItems = [
    { to: '/', label: 'Spielen', end: true },
    { to: '/block', label: 'Block' },
    { to: '/stammtisch', label: 'Stammtisch' },
    { to: '/statistik', label: 'Statistik' },
    { to: '/spiele', label: 'Spiele' },
  ];

  return (
    <SessionContext.Provider value={{ session, profile, authLoading }}>
      <div className="app-shell">
        <header className="site-bar">
          <NavLink to="/" className="wordmark">
            Wattstat
          </NavLink>

          <nav className="tab-nav" aria-label="Hauptnavigation">
            {navItems.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => (isActive ? 'tab-link active' : 'tab-link')}>
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="account-shell">
            {session && profile ? (
              <div className="account-chip">
                <div>
                  <strong>{profile.username}</strong>
                  <span>angemeldet</span>
                </div>
                <button className="ghost-button" type="button" onClick={handleSignOut}>
                  Abmelden
                </button>
              </div>
            ) : isSupabaseConfigured && !authLoading ? (
              <>
                <button
                  className={authOpen ? 'secondary-button account-toggle active' : 'secondary-button account-toggle'}
                  type="button"
                  onClick={() => setAuthOpen((open) => !open)}
                  aria-expanded={authOpen}
                >
                  Konto
                </button>
                {authOpen ? (
                  <>
                    <button className="auth-backdrop" type="button" aria-label="Konto schließen" onClick={() => setAuthOpen(false)} />
                    <section className="panel auth-popover" role="dialog" aria-modal="true" aria-label="Konto">
                      <div className="auth-popover-head">
                        <h2>Konto</h2>
                        <button className="ghost-button auth-close" type="button" onClick={() => setAuthOpen(false)}>
                          Schließen
                        </button>
                      </div>
                      <AuthPanel onDone={() => setAuthOpen(false)} />
                    </section>
                  </>
                ) : null}
              </>
            ) : null}
          </div>
        </header>

        {gamesLoading ? <p className="muted loading-line">Spiele werden geladen…</p> : null}
        {loadError ? <p className="error-text">{loadError}</p> : null}

        <main className="site-main">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/tisch/:code" element={<TablePage onGameRecorded={() => setGamesRefreshKey((key) => key + 1)} />} />
            <Route
              path="/block"
              element={
                <NewGamePage
                  onSaveGame={handleSaveGame}
                  initialGame={editingGame}
                  currentUsername={profile?.username ?? null}
                  currentUserId={profile?.userId ?? null}
                  onCancelEdit={() => setEditingGame(null)}
                />
              }
            />
            <Route path="/spiele" element={<SavedGamesPage games={games} onEditGame={handleEditGame} onDeleteGame={handleDeleteGame} />} />
            <Route path="/statistik" element={<StatisticsPage games={games} />} />
            <Route path="/stammtisch" element={<StammtischPage games={games} />} />
            <Route path="/regeln" element={<RulesPage />} />
            <Route path="/ueben" element={<PracticePage />} />
            <Route path="/passwort-neu" element={<PasswordResetPage />} />
            <Route path="*" element={<HomePage />} />
          </Routes>
        </main>
      </div>
    </SessionContext.Provider>
  );
}

export default App;
