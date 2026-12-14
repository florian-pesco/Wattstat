import { useState } from 'react';
import type { FormEvent } from 'react';
import { getSupabaseRedirectUrl, supabase } from '../lib/supabase';

type AuthMode = 'sign-in' | 'sign-up';

interface AuthPanelProps {
  onDone?: () => void;
  intro?: string;
}

export function AuthPanel({ onDone, intro }: AuthPanelProps) {
  const [mode, setMode] = useState<AuthMode>('sign-in');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) {
      return;
    }

    setError(null);
    setNotice(null);
    setBusy(true);

    try {
      if (mode === 'sign-up') {
        if (username.trim().length < 3) {
          setError('Der Benutzername muss mindestens 3 Zeichen lang sein.');
          return;
        }

        const { data, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: getSupabaseRedirectUrl(),
            data: { username: username.trim() },
          },
        });

        if (signUpError) {
          setError(signUpError.message);
          return;
        }

        if (data.session) {
          onDone?.();
        } else {
          setNotice('Konto erstellt. Bitte bestätige zuerst deine E-Mail und melde dich dann an.');
          setMode('sign-in');
        }
        return;
      }

      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
      if (signInError) {
        setError(signInError.message);
        return;
      }
      onDone?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack auth-panel">
      {intro ? <p className="muted">{intro}</p> : null}
      <div className="auth-mode-switch">
        <button className={mode === 'sign-in' ? 'filter-button active' : 'filter-button'} type="button" onClick={() => setMode('sign-in')}>
          Einloggen
        </button>
        <button className={mode === 'sign-up' ? 'filter-button active' : 'filter-button'} type="button" onClick={() => setMode('sign-up')}>
          Registrieren
        </button>
      </div>

      <form className="auth-form compact-auth-form" onSubmit={handleSubmit}>
        {mode === 'sign-up' ? (
          <label className="field slim-field">
            <span>Benutzername</span>
            <input type="text" placeholder="dein Name am Tisch" value={username} onChange={(e) => setUsername(e.target.value)} required />
          </label>
        ) : null}
        <label className="field slim-field">
          <span>E-Mail</span>
          <input type="email" autoComplete="email" placeholder="du@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field slim-field">
          <span>Passwort</span>
          <input
            type="password"
            autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
            placeholder="Mindestens 6 Zeichen"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <button className="primary-button" type="submit" disabled={busy}>
          {busy ? 'Prüft…' : mode === 'sign-in' ? 'Einloggen' : 'Konto erstellen'}
        </button>
      </form>

      {notice ? <p className="success-text">{notice}</p> : null}
      {error ? <p className="error-text">{error}</p> : null}
    </div>
  );
}
