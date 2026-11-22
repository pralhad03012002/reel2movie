import { FC, FormEvent, useState } from 'react';
import './tokens.css';
import { usernameKey, validUsername } from '../social-lib.js';
import { type ClaimResult } from '../useSocial';

const field = 'mt-1.5 h-12 w-full rounded-xl border border-[var(--rp-line-strong)] bg-[var(--rp-surface)] px-4 text-[15px] text-[var(--rp-text)] outline-none focus:border-[var(--rp-accent)] focus-visible:ring-2 focus-visible:ring-[var(--rp-accent)]';

// Shown once, after sign-in, until a username is claimed. Plain on purpose; visual polish comes later.
export const UsernameGate: FC<{
  onClaim: (username: string, name: string) => Promise<ClaimResult>;
}> = ({ onClaim }) => {
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = usernameKey(username);
  const ok = validUsername(key);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ok || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await onClaim(key, key);
      if (r === 'taken') setError(`@${key} is already taken, try another`);
      else if (r === 'invalid') setError('Check the username, then try again.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[26rem] flex-col justify-center bg-[var(--rp-bg)] px-6 py-16 text-[var(--rp-text)]">
      <h1 className="rp-display text-[28px] font-medium leading-tight">Pick a username</h1>
      <p className="mb-8 mt-2 text-[14.5px] leading-relaxed text-[var(--rp-muted)]">Friends find you by it. Your email is never shown.</p>
      <form onSubmit={submit} noValidate>
        <label htmlFor="rp-username" className="text-[13.5px] font-medium">Username</label>
        <input
          id="rp-username" value={username} onChange={(e) => { setUsername(e.target.value); setError(''); }}
          autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" maxLength={40}
          aria-describedby="rp-username-hint rp-username-error" className={field}
        />
        <p id="rp-username-hint" className="mt-1.5 text-[12.5px] leading-snug text-[var(--rp-muted)]">3 to 20 characters: lowercase letters, digits, dot, underscore. It cannot be changed later.</p>
        <p id="rp-username-error" role="alert" aria-live="assertive" className="mt-1.5 min-h-[1.25rem] text-[13px] leading-snug text-[var(--rp-danger)]">{error}</p>

        <button
          type="submit" disabled={!ok || busy} aria-busy={busy}
          className="mt-6 h-[52px] w-full rounded-full bg-[#f5f2ea] text-[15px] font-semibold text-[var(--rp-raised)] focus-visible:ring-2 focus-visible:ring-[var(--rp-accent)] disabled:opacity-50"
        >
          {busy ? 'Saving' : 'Continue'}
        </button>
      </form>
    </main>
  );
};
