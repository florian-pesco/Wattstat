import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { AuthPanel } from '../components/AuthPanel';
import { useSessionState } from '../lib/session';
import { formatDate } from '../lib/format';
import {
  acceptFriend,
  createPost,
  deletePost,
  getPlayerSummary,
  getProfiles,
  listFeed,
  listFriendships,
  removeFriendship,
  requestFriend,
  searchProfiles,
  signedPhotoUrls,
  toggleLike,
} from '../lib/social';
import type { Friendship, GameSummary, PlayerSummary, Post, ProfileLite } from '../lib/social';
import type { Game } from '../types';

interface StammtischPageProps {
  games: Game[];
}

export function StammtischPage({ games }: StammtischPageProps) {
  const { session } = useSessionState();
  const userId = session?.user.id ?? null;

  if (!userId) {
    return (
      <section className="page stack">
        <div className="section-heading">
          <h1>Stammtisch</h1>
          <p>Freunde, Fotos vom Watt-Abend und wer gerade die Nase vorn hat.</p>
        </div>
        <div className="panel">
          <AuthPanel intro="Der Stammtisch braucht ein Konto." />
        </div>
      </section>
    );
  }

  return <Stammtisch userId={userId} games={games} />;
}

function Stammtisch({ userId, games }: { userId: string; games: Game[] }) {
  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [photos, setPhotos] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const [nextFriendships, nextPosts] = await Promise.all([listFriendships(), listFeed()]);
      const ids = new Set<string>();
      nextFriendships.forEach((f) => {
        ids.add(f.requester_id);
        ids.add(f.addressee_id);
      });
      nextPosts.forEach((p) => ids.add(p.author_id));
      const [nextNames, nextPhotos] = await Promise.all([
        getProfiles([...ids]),
        signedPhotoUrls(nextPosts.map((p) => p.photo_path).filter((p): p is string => Boolean(p))),
      ]);
      setFriendships(nextFriendships);
      setPosts(nextPosts);
      setNames(nextNames);
      setPhotos(nextPhotos);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Stammtisch konnte nicht geladen werden.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const accepted = friendships.filter((f) => f.status === 'accepted');
  const incoming = friendships.filter((f) => f.status === 'pending' && f.addressee_id === userId);
  const outgoing = friendships.filter((f) => f.status === 'pending' && f.requester_id === userId);
  const otherId = (f: Friendship) => (f.requester_id === userId ? f.addressee_id : f.requester_id);
  const nameOf = (id: string) => names.get(id) ?? '…';

  return (
    <section className="page stack">
      <div className="section-heading">
        <h1>Stammtisch</h1>
        <p>Freunde, Fotos vom Watt-Abend und wer gerade die Nase vorn hat.</p>
      </div>
      {error ? <p className="error-text">{error}</p> : null}

      <div className="stammtisch-grid">
        <div className="stack">
          <Composer userId={userId} games={games} onPosted={refresh} />
          {loading ? <p className="muted">Lädt…</p> : null}
          {!loading && posts.length === 0 ? (
            <div className="panel empty-state">
              <h2>Noch ruhig hier</h2>
              <p>Teile dein letztes Spiel oder ein Foto vom Tisch. Deine Freunde sehen es hier.</p>
            </div>
          ) : null}
          {posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              author={nameOf(post.author_id)}
              photoUrl={post.photo_path ? photos.get(post.photo_path) : undefined}
              userId={userId}
              onChanged={refresh}
            />
          ))}
        </div>

        <div className="stack">
          <FriendSearch userId={userId} existing={friendships} onChanged={refresh} />

          {incoming.length > 0 ? (
            <div className="panel stack">
              <h3>Anfragen</h3>
              {incoming.map((f) => (
                <div className="friend-row" key={f.id}>
                  <strong>{nameOf(f.requester_id)}</strong>
                  <div className="row-actions">
                    <button className="primary-button small" type="button" onClick={() => acceptFriend(f.id).then(refresh)}>
                      Annehmen
                    </button>
                    <button className="ghost-button small" type="button" onClick={() => removeFriendship(f.id).then(refresh)}>
                      Ablehnen
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div className="panel stack">
            <h3>Freunde ({accepted.length})</h3>
            {accepted.length === 0 ? <p className="muted">Such oben nach Benutzernamen deiner Watt-Runde.</p> : null}
            {accepted.map((f) => (
              <FriendRow key={f.id} name={nameOf(otherId(f))} friendId={otherId(f)} onRemove={() => removeFriendship(f.id).then(refresh)} />
            ))}
            {outgoing.length > 0 ? (
              <p className="muted small-text">Wartet auf Antwort: {outgoing.map((f) => nameOf(f.addressee_id)).join(', ')}</p>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

function FriendRow({ name, friendId, onRemove }: { name: string; friendId: string; onRemove: () => void }) {
  const [summary, setSummary] = useState<PlayerSummary | null | undefined>(undefined);
  const [open, setOpen] = useState(false);

  async function toggle() {
    setOpen((value) => !value);
    if (summary === undefined) {
      setSummary(await getPlayerSummary(friendId).catch(() => null));
    }
  }

  return (
    <div className="friend-block">
      <div className="friend-row">
        <button type="button" className="link-button" onClick={toggle} aria-expanded={open}>
          {name}
        </button>
        <button className="ghost-button small" type="button" onClick={() => window.confirm(`${name} entfernen?`) && onRemove()}>
          Entfernen
        </button>
      </div>
      {open ? (
        summary ? (
          <div className="friend-stats">
            <span>{summary.games} Spiele</span>
            <span>{summary.games > 0 ? Math.round((summary.wins / summary.games) * 100) : 0}% Siege</span>
            <span>{summary.onlineGames} online</span>
            {summary.lastPlayedAt ? <span>zuletzt {formatDate(summary.lastPlayedAt)}</span> : null}
          </div>
        ) : summary === null ? (
          <p className="muted small-text">Keine Daten.</p>
        ) : (
          <p className="muted small-text">Lädt…</p>
        )
      ) : null}
    </div>
  );
}

function FriendSearch({ userId, existing, onChanged }: { userId: string; existing: Friendship[]; onChanged: () => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProfileLite[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      return;
    }
    const handle = window.setTimeout(() => {
      searchProfiles(query).then(setResults).catch(() => setResults([]));
    }, 250);
    return () => window.clearTimeout(handle);
  }, [query]);

  const known = new Set(existing.flatMap((f) => [f.requester_id, f.addressee_id]));

  async function add(profile: ProfileLite) {
    try {
      await requestFriend(userId, profile.user_id);
      setMessage(`Anfrage an ${profile.username} geschickt.`);
      setQuery('');
      onChanged();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Anfrage fehlgeschlagen.');
    }
  }

  return (
    <div className="panel stack">
      <h3>Freunde finden</h3>
      <input
        className="text-input"
        type="search"
        placeholder="Benutzername suchen"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Benutzername suchen"
      />
      {results.map((profile) => (
        <div className="friend-row" key={profile.user_id}>
          <span>{profile.username}</span>
          {known.has(profile.user_id) ? (
            <span className="muted small-text">verbunden</span>
          ) : (
            <button className="secondary-button small" type="button" onClick={() => add(profile)}>
              Hinzufügen
            </button>
          )}
        </div>
      ))}
      {message ? <p className="muted small-text">{message}</p> : null}
    </div>
  );
}

function summarize(game: Game): GameSummary {
  return {
    finalA: game.finalTotals.A,
    finalB: game.finalTotals.B,
    won: game.winnerTeam === 'A',
    teamA: [...game.teamA.players],
    teamB: [...game.teamB.players],
    targetScore: game.targetScore,
    source: game.source ?? 'wattblock',
  };
}

function Composer({ userId, games, onPosted }: { userId: string; games: Game[]; onPosted: () => void }) {
  const [body, setBody] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [gameId, setGameId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recentGames = useMemo(() => games.slice(0, 8), [games]);
  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim() && !photo && !gameId) {
      setError('Schreib etwas, häng ein Foto oder ein Spiel an.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const game = recentGames.find((g) => g.id === gameId);
      await createPost({ authorId: userId, body, photo, gameId: game?.id ?? null, gameSummary: game ? summarize(game) : null });
      setBody('');
      setPhoto(null);
      setGameId('');
      onPosted();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Konnte nicht posten.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel stack composer" onSubmit={submit}>
      <textarea
        rows={2}
        placeholder="Wie war der Watter? Wer hat geschummelt?"
        value={body}
        maxLength={1000}
        onChange={(e) => setBody(e.target.value)}
        aria-label="Beitrag"
      />
      {preview ? <img className="composer-preview" src={preview} alt="Vorschau" /> : null}
      <div className="composer-tools">
        <label className="secondary-button small file-button">
          {photo ? 'Foto ändern' : 'Foto'}
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} hidden />
        </label>
        <select value={gameId} onChange={(e) => setGameId(e.target.value)} aria-label="Spiel anhängen">
          <option value="">Kein Spiel anhängen</option>
          {recentGames.map((game) => (
            <option key={game.id} value={game.id}>
              {formatDate(game.playedAt)} · {game.finalTotals.A}:{game.finalTotals.B} {game.winnerTeam === 'A' ? '(Sieg)' : ''}
            </option>
          ))}
        </select>
        <button className="primary-button small" type="submit" disabled={busy}>
          {busy ? 'Postet…' : 'Posten'}
        </button>
      </div>
      {error ? <p className="error-text">{error}</p> : null}
    </form>
  );
}

function PostCard({
  post,
  author,
  photoUrl,
  userId,
  onChanged,
}: {
  post: Post;
  author: string;
  photoUrl?: string;
  userId: string;
  onChanged: () => void;
}) {
  const liked = post.likes.some((like) => like.user_id === userId);
  const summary = post.game_summary;

  return (
    <article className="panel post-card">
      <header className="post-head">
        <strong>{author}</strong>
        <span className="muted small-text">{formatDate(post.created_at)}</span>
      </header>
      {post.body ? <p className="post-body">{post.body}</p> : null}
      {summary ? (
        <div className={`post-game ${summary.won ? 'post-game-win' : 'post-game-loss'}`}>
          <span className="post-game-score">
            {summary.finalA}:{summary.finalB}
          </span>
          <span>
            {summary.teamA.join(' & ')} gegen {summary.teamB.join(' & ')}
          </span>
          <span className="muted small-text">
            {summary.won ? 'Sieg' : 'Niederlage'} · auf {summary.targetScore}
            {summary.source === 'online' ? ' · online' : ''}
          </span>
        </div>
      ) : null}
      {photoUrl ? <img className="post-photo" src={photoUrl} alt={`Foto von ${author}`} loading="lazy" /> : null}
      <footer className="post-actions">
        <button
          type="button"
          className={liked ? 'like-button liked' : 'like-button'}
          onClick={() => toggleLike(post.id, userId, liked).then(onChanged)}
          aria-pressed={liked}
        >
          Prost {post.likes.length > 0 ? `· ${post.likes.length}` : ''}
        </button>
        {post.author_id === userId ? (
          <button
            type="button"
            className="ghost-button small"
            onClick={() => window.confirm('Beitrag löschen?') && deletePost(post).then(onChanged)}
          >
            Löschen
          </button>
        ) : null}
      </footer>
    </article>
  );
}
