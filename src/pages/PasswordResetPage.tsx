import { useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AuthPanel } from '../components/AuthPanel';
import { supabase } from '../lib/supabase';
import { useSessionState } from '../lib/session';

/** Reached from the reset e-mail: the link signs you in for this one purpose, here you choose the new password. */
export function PasswordResetPage() {
  const navigate = useNavigate();
  const { session, authLoading } = useSessionState();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setError(null);
    if (password.length < 6) {
      setError('Das Passwort braucht mindestens 6 Zeichen.');
      return;
    }
    if (password !== repeat) {
      setError('Die beiden Passwörter sind nicht gleich.');
      return;
    }
    setBusy(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setError(updateError.message);
        return;
      }
      setDone(true);
    } finally {
      setBusy(false);
    }
  }

  if (authLoading) {
    return <p className="muted loading-line">Einen Moment…</p>;
  }

  return (
    <section className="page stack password-page">
      <div className="panel stack">
        <div className="section-heading compact">
          <h2>Neues Passwort</h2>
        </div>
        {done ? (
          <>
            <p className="success-text">Passwort geändert. Du bist angemeldet.</p>
            <button className="primary-button" type="button" onClick={() => navigate('/')}>
              Zum Spielen
            </button>
          </>
        ) : session ? (
          <form className="auth-form compact-auth-form" onSubmit={handleSubmit}>
            <label className="field slim-field">
              <span>Neues Passwort</span>
              <input type="password" autoComplete="new-password" placeholder="Mindestens 6 Zeichen" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
            <label className="field slim-field">
              <span>Nochmal</span>
              <input type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required />
            </label>
            <button className="primary-button" type="submit" disabled={busy}>
              {busy ? 'Speichert…' : 'Passwort speichern'}
            </button>
            {error ? <p className="error-text">{error}</p> : null}
          </form>
        ) : (
          <>
            <p className="muted">Der Link ist abgelaufen oder wurde schon benutzt. Fordere einfach einen neuen an.</p>
            <AuthPanel />
          </>
        )}
      </div>
    </section>
  );
}
