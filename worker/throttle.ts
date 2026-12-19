import { DurableObject } from 'cloudflare:workers';
import { verifyPassword } from './auth';
import type { Env } from './types';

/**
 * Login brute-force guard and password verifier. One Durable Object holds the
 * failure counters for every client key so a burst of parallel guesses cannot
 * slip past an in-memory or per-isolate limit.
 *
 * Each attempt is counted before the password is checked; a successful login
 * clears the counter. Ten failures in a window lock that key for the next
 * fifteen minutes.
 *
 * PBKDF2 runs here instead of in the outer Worker request: on the Workers Free
 * plan the Worker has a 10 ms CPU budget, while Durable Object invocations get
 * their own 30 second budget. The outer Worker only forwards the password over
 * the internal binding and signs the session cookie.
 */

export const MAX_LOGIN_FAILURES = 10;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;

type AttemptRow = {
  failures: number;
  window_start: number;
  blocked_until: number;
};

type BeginResult = {
  allowed: boolean;
  retryAfter: number;
};

type AttemptBody = {
  key?: unknown;
  password?: unknown;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function keyFromBody(body: AttemptBody): string {
  return typeof body.key === 'string' && body.key.trim()
    ? body.key.trim().slice(0, 120)
    : 'unknown';
}

export class LoginThrottle extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS attempts (
         key TEXT PRIMARY KEY,
         failures INTEGER NOT NULL,
         window_start INTEGER NOT NULL,
         blocked_until INTEGER NOT NULL
       );`,
    );
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return json({ status: 'error', message: 'Method not allowed' }, 405);
    }

    const url = new URL(request.url);
    if (url.pathname !== '/attempt') {
      return json({ status: 'error', message: 'Not found' }, 404);
    }

    const body = (await request.json().catch(() => null)) as AttemptBody | null;
    if (!body || typeof body.password !== 'string') {
      return json({ status: 'error', message: 'Bad request' }, 400);
    }

    const key = keyFromBody(body);
    const gate = this.begin(key);
    if (!gate.allowed) {
      return json({
        status: 'blocked',
        retryAfter: gate.retryAfter,
      });
    }

    const passwordHash = this.env.AUTH_PASSWORD_HASH?.trim() ?? '';
    let valid = false;
    try {
      valid = await verifyPassword(body.password, passwordHash);
    } catch (error) {
      console.error('Password verification failed', error);
      return json({ status: 'unavailable' }, 503);
    }

    if (!valid) {
      return json({ status: 'invalid' });
    }

    this.ctx.storage.sql.exec('DELETE FROM attempts WHERE key = ?', key);
    return json({ status: 'ok' });
  }

  private begin(key: string): BeginResult {
    const now = Date.now();

    return this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      const row = sql
        .exec<AttemptRow>(
          'SELECT failures, window_start, blocked_until FROM attempts WHERE key = ?',
          key,
        )
        .toArray()[0];

      if (row && row.blocked_until > now) {
        return {
          allowed: false,
          retryAfter: Math.max(1, Math.ceil((row.blocked_until - now) / 1_000)),
        };
      }

      const lockExpired = Boolean(
        row && row.blocked_until > 0 && row.blocked_until <= now,
      );
      let failures = row?.failures ?? 0;
      let windowStart = row?.window_start ?? now;

      if (!row || lockExpired || windowStart + LOGIN_WINDOW_MS <= now) {
        failures = 0;
        windowStart = now;
      }

      failures += 1;
      const blockedUntil =
        failures >= MAX_LOGIN_FAILURES ? now + LOGIN_LOCK_MS : 0;

      sql.exec(
        `INSERT INTO attempts (key, failures, window_start, blocked_until)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           failures = excluded.failures,
           window_start = excluded.window_start,
           blocked_until = excluded.blocked_until`,
        key,
        failures,
        windowStart,
        blockedUntil,
      );

      // The attempt that hits the threshold still gets checked; the next one
      // waits for the lock to expire unless this attempt succeeds and clears.
      return { allowed: true, retryAfter: 0 };
    });
  }
}
