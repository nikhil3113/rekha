import { useCallback, useEffect, useRef, useState } from 'react';

type SessionInfo = {
  authenticated: boolean;
  authConfigured: boolean;
  user: string | null;
};

/**
 * Keeps the browser's session honest and offers a sign-out button.
 *
 * The Worker gates the app shell and every API, so this is mainly for an open
 * tab or cached PWA shell whose cookie expired: once a session check comes
 * back signed out, send the browser to the login page. In local dev, where
 * login is not configured, nothing is shown.
 */
export function AccountControl() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const checking = useRef(false);

  const check = useCallback(async () => {
    if (checking.current) return;
    checking.current = true;

    try {
      const response = await fetch('/api/auth/session', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return;

      const body = (await response.json()) as Partial<SessionInfo>;
      const next: SessionInfo = {
        authenticated: body.authenticated === true,
        authConfigured: body.authConfigured === true,
        user: typeof body.user === 'string' ? body.user : null,
      };
      setSession(next);

      if (next.authConfigured && !next.authenticated) {
        window.location.replace('/api/login');
      }
    } catch {
      // Offline or the Worker is unreachable: keep working locally.
    } finally {
      checking.current = false;
    }
  }, []);

  useEffect(() => {
    void check();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [check]);

  if (!session?.authenticated || !session.authConfigured) return null;

  const signOut = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: '{}',
      });
      if (response.ok) {
        window.location.replace('/api/login');
        return;
      }
    } catch {
      // Offline: leave the session alone and let the button be retried.
    }
    setBusy(false);
  };

  return (
    <button
      type="button"
      className="signout-button"
      onClick={() => void signOut()}
      disabled={busy}
      title={session.user ? `Signed in as ${session.user}` : 'Log out'}
    >
      {busy ? 'Logging out…' : 'Log out'}
    </button>
  );
}
