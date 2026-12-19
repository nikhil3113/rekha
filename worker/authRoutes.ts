import {
  authConfigured,
  clearSessionCookie,
  ownerIdentity,
  resolveAuth,
  sessionCookie,
  sessionNeedsRenewal,
  signSession,
} from './auth';
import { loginPageHtml } from './loginPage';
import { jsonResponse } from './upstox';
import type { Env } from './types';

const MAX_LOGIN_BODY_BYTES = 4096;
const MAX_PASSWORD_LENGTH = 1024;
const THROTTLE_KEY = 'login';

function requestIsSecure(request: Request): boolean {
  return new URL(request.url).protocol === 'https:';
}

function clientKey(request: Request): string {
  const ip = request.headers.get('cf-connecting-ip')?.trim();
  return ip ? ip.slice(0, 120) : 'unknown';
}

function throttleStub(env: Env) {
  return env.AUTH_GUARD.getByName(THROTTLE_KEY);
}

type AttemptOutcome =
  | { status: 'ok' }
  | { status: 'invalid' }
  | { status: 'blocked'; retryAfter: number }
  | null;

/**
 * The LoginThrottle Durable Object counts the attempt and verifies the PBKDF2
 * hash. Keeping the expensive derivation there avoids the Workers Free plan's
 * 10 ms CPU budget on the outer Worker request.
 */
async function attemptLogin(
  env: Env,
  key: string,
  password: string,
): Promise<AttemptOutcome> {
  try {
    const response = await throttleStub(env).fetch(
      'https://login-throttle/attempt',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, password }),
      },
    );
    if (!response.ok) return null;

    const body = (await response.json()) as {
      status?: unknown;
      retryAfter?: unknown;
    };
    if (body.status === 'ok') return { status: 'ok' };
    if (body.status === 'invalid') return { status: 'invalid' };
    if (body.status === 'blocked') {
      return {
        status: 'blocked',
        retryAfter:
          typeof body.retryAfter === 'number' &&
          Number.isFinite(body.retryAfter)
            ? body.retryAfter
            : 1,
      };
    }
    return null;
  } catch (error) {
    console.warn('Login throttle unavailable', error);
    return null;
  }
}

function retryMessage(seconds: number): string {
  const safe = Math.max(1, Math.ceil(seconds));
  if (safe >= 60) {
    const minutes = Math.ceil(safe / 60);
    return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  }
  return `Too many attempts. Try again in ${safe} second${safe === 1 ? '' : 's'}.`;
}

function methodNotAllowed(allowed: string): Response {
  return jsonResponse(
    { status: 'error', message: 'Method not allowed' },
    405,
    'no-store',
    { Allow: allowed },
  );
}

async function handleSession(request: Request, env: Env): Promise<Response> {
  const identity = await resolveAuth(request, env);
  const configured = authConfigured(env);
  const headers = new Headers();

  if (
    identity?.via === 'session' &&
    identity.payload &&
    sessionNeedsRenewal(identity.payload)
  ) {
    const secret = env.AUTH_SECRET?.trim();
    if (secret) {
      const token = await signSession(secret, identity.user);
      headers.set(
        'Set-Cookie',
        sessionCookie(token, { secure: requestIsSecure(request) }),
      );
    }
  }

  return jsonResponse(
    {
      status: 'ok',
      authenticated: Boolean(identity),
      user: identity?.user ?? null,
      authConfigured: configured,
    },
    200,
    'no-store',
    headers,
  );
}

async function handleLogin(request: Request, env: Env): Promise<Response> {
  if (!authConfigured(env)) {
    return jsonResponse(
      {
        status: 'error',
        code: 'auth_not_configured',
        message: 'Sign-in is not configured on this Worker yet.',
      },
      503,
    );
  }

  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return jsonResponse(
      {
        status: 'error',
        code: 'invalid_request',
        message: 'Content-Type must be application/json',
      },
      415,
    );
  }

  if (Number(request.headers.get('content-length') ?? '0') > MAX_LOGIN_BODY_BYTES) {
    return jsonResponse(
      { status: 'error', code: 'invalid_request', message: 'Request is too large' },
      413,
    );
  }

  const raw = await request.text();
  if (raw.length > MAX_LOGIN_BODY_BYTES) {
    return jsonResponse(
      { status: 'error', code: 'invalid_request', message: 'Request is too large' },
      413,
    );
  }

  let body: { password?: unknown };
  try {
    body = JSON.parse(raw) as { password?: unknown };
  } catch {
    return jsonResponse(
      { status: 'error', code: 'invalid_request', message: 'Body must be JSON' },
      400,
    );
  }

  if (
    typeof body.password !== 'string' ||
    body.password.length === 0 ||
    body.password.length > MAX_PASSWORD_LENGTH
  ) {
    return jsonResponse(
      { status: 'error', code: 'invalid_request', message: 'A password is required' },
      400,
    );
  }

  const secret = env.AUTH_SECRET?.trim() ?? '';
  const key = clientKey(request);
  const outcome = await attemptLogin(env, key, body.password);

  if (!outcome) {
    return jsonResponse(
      {
        status: 'error',
        code: 'auth_unavailable',
        message: 'Sign-in is temporarily unavailable. Try again shortly.',
      },
      503,
    );
  }

  if (outcome.status === 'blocked') {
    const retryAfter = Math.max(1, Math.ceil(outcome.retryAfter));
    return jsonResponse(
      {
        status: 'error',
        code: 'too_many_attempts',
        message: retryMessage(retryAfter),
      },
      429,
      'no-store',
      { 'Retry-After': String(retryAfter) },
    );
  }

  if (outcome.status !== 'ok') {
    return jsonResponse(
      {
        status: 'error',
        code: 'invalid_credentials',
        message: 'Incorrect password.',
      },
      401,
    );
  }

  const user = ownerIdentity(env);
  const token = await signSession(secret, user);
  return jsonResponse(
    { status: 'ok', user },
    200,
    'no-store',
    {
      'Set-Cookie': sessionCookie(token, {
        secure: requestIsSecure(request),
      }),
    },
  );
}

async function handleLogout(request: Request): Promise<Response> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return jsonResponse(
      {
        status: 'error',
        code: 'invalid_request',
        message: 'Content-Type must be application/json',
      },
      415,
    );
  }

  return jsonResponse({ status: 'ok' }, 200, 'no-store', {
    'Set-Cookie': clearSessionCookie(requestIsSecure(request)),
  });
}

/** Auth API routes. Returns null when the request is not an auth route. */
export async function handleAuth(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);

  if (url.pathname === '/api/auth/session') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return methodNotAllowed('GET, HEAD');
    }
    return handleSession(request, env);
  }

  if (url.pathname === '/api/auth/login') {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    return handleLogin(request, env);
  }

  if (url.pathname === '/api/auth/logout') {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    return handleLogout(request);
  }

  if (url.pathname.startsWith('/api/auth/')) {
    return jsonResponse({ status: 'error', message: 'Not found' }, 404);
  }

  return null;
}

function nonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

function loginPageResponse(request: Request, env: Env): Response {
  const value = nonce();
  const html = loginPageHtml({
    configured: authConfigured(env),
    nonce: value,
  });

  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy':
      `default-src 'none'; script-src 'nonce-${value}'; style-src 'nonce-${value}'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  });

  return new Response(request.method === 'HEAD' ? null : html, {
    status: 200,
    headers,
  });
}

export async function handleLoginPage(
  request: Request,
  env: Env,
): Promise<Response> {
  const identity = await resolveAuth(request, env);
  if (identity) {
    return new Response(null, {
      status: 302,
      headers: { Location: '/', 'Cache-Control': 'no-store' },
    });
  }

  return loginPageResponse(request, env);
}

/**
 * Entry point under `/api` so a service worker from a build predating the
 * login gate (which intercepted every navigation except `/api/*`) passes
 * through to the Worker. Unauthenticated requests get the login page; after
 * login the authenticated request gets the current app shell directly. The
 * client then refreshes `/sw.js` and normalizes the URL back to `/` once the
 * new worker controls the page.
 */
export async function handleLoginAppEntry(
  request: Request,
  env: Env,
): Promise<Response> {
  const identity = await resolveAuth(request, env);
  if (!identity) return loginPageResponse(request, env);

  const url = new URL(request.url);
  const appRequest = new Request(new URL('/', url).toString(), {
    method: request.method,
    headers: { Accept: 'text/html' },
  });
  const response = await env.ASSETS.fetch(appRequest);
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');

  return new Response(request.method === 'HEAD' ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
