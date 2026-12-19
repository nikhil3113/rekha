import assert from 'node:assert/strict';

/**
 * End-to-end check for the own-login gate. Run a local Worker with login
 * secrets configured, then run this script (see README).
 */

const base = (process.env.REKHA_URL ?? 'http://127.0.0.1:8790').replace(/\/+$/, '');
const password = process.env.REKHA_TEST_PASSWORD ?? 'correct horse battery staple';
const expectedUser = (process.env.REKHA_TEST_OWNER ?? 'owner').toLowerCase();
const runId = crypto.randomUUID().slice(0, 8);

async function waitForWorker() {
  const deadline = Date.now() + 30_000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return response.json();
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Worker did not start at ${base}: ${lastError ?? 'timeout'}`);
}

function cookieFrom(response) {
  const values =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') ?? ''];
  return values[0]?.split(';')[0] ?? '';
}

async function login(pass, ip) {
  return fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'CF-Connecting-IP': ip,
    },
    body: JSON.stringify({ password: pass }),
  });
}

const health = await waitForWorker();
assert.equal(health.status, 'ok');
assert.equal(health.authConfigured, true);
assert.equal(health.sync, true);

// Unauthenticated APIs and assets are blocked; HTML navigation redirects.
{
  const api = await fetch(`${base}/api/sync/docs`);
  assert.equal(api.status, 401);
  const body = await api.json();
  assert.equal(body.code, 'auth_required');

  const unknown = await fetch(`${base}/api/does-not-exist`);
  assert.equal(unknown.status, 401);

  const manifest = await fetch(`${base}/manifest.webmanifest`);
  assert.equal(manifest.status, 401);

  const root = await fetch(`${base}/`);
  assert.equal(root.status, 401);

  const page = await fetch(`${base}/`, {
    headers: { Accept: 'text/html,application/xhtml+xml' },
    redirect: 'manual',
  });
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/api/login');
}

// Login page itself is public, standalone and not cached, including the
// /api/login entry that old service workers let through.
for (const path of ['/login', '/api/login']) {
  const response = await fetch(`${base}${path}`, {
    headers: { Accept: 'text/html' },
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/html/);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  const html = await response.text();
  assert.match(html, /id="login-form"/);
  assert.match(html, /type="password"/);
  assert.ok(html.includes("window.location.replace('/api/login')"));
  assert.equal(html.includes('Cloudflare Access'), false);
  const csp = response.headers.get('content-security-policy') ?? '';
  assert.match(csp, /script-src 'nonce-[0-9a-f]+'/);
  assert.match(html, /<script nonce="[0-9a-f]+">/);
}

// Unauthenticated session probe.
{
  const response = await fetch(`${base}/api/auth/session`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.authenticated, false);
  assert.equal(body.user, null);
  assert.equal(body.authConfigured, true);
}

// Bad request shapes for login and logout.
{
  const noJson = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: 'password=abc',
  });
  assert.equal(noJson.status, 415);

  const badJson = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  });
  assert.equal(badJson.status, 400);

  const empty = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: '' }),
  });
  assert.equal(empty.status, 400);

  const wrongMethod = await fetch(`${base}/api/auth/login`);
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'POST');

  const logoutNoJson = await fetch(`${base}/api/auth/logout`, { method: 'POST' });
  assert.equal(logoutNoJson.status, 415);
}

// Wrong password is rejected without a cookie.
{
  const response = await login('not the password', `test-${runId}-wrong`);
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.equal(body.code, 'invalid_credentials');
  assert.equal(response.headers.get('set-cookie'), null);
}

// Correct password creates an HttpOnly session cookie and unlocks the app.
let cookie;
{
  const response = await login(password, `test-${runId}-main`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.user, expectedUser);

  const setCookie = response.headers.getSetCookie().join('\n');
  assert.match(setCookie, /rekha_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Max-Age=2592000/);
  assert.match(setCookie, /Path=\//);
  assert.equal(/;\s*Secure/i.test(setCookie), false);
  cookie = cookieFrom(response);
  assert.ok(cookie.length > 40);
}

// Session probe is now authenticated and does not reissue a fresh cookie.
{
  const response = await fetch(`${base}/api/auth/session`, {
    headers: { Cookie: cookie },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.authenticated, true);
  assert.equal(body.user, expectedUser);
  assert.equal(response.headers.get('set-cookie'), null);
}

// Authenticated requests reach the SPA, assets, sync and get 404 on unknown APIs.
{
  const page = await fetch(`${base}/`, {
    headers: { Accept: 'text/html', Cookie: cookie },
  });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /id="root"/);

  const manifest = await fetch(`${base}/manifest.webmanifest`, {
    headers: { Cookie: cookie },
  });
  assert.equal(manifest.status, 200);

  const sync = await fetch(`${base}/api/sync/docs`, {
    headers: { Cookie: cookie },
  });
  assert.equal(sync.status, 200);
  const syncBody = await sync.json();
  assert.equal(syncBody.status, 'ok');
  assert.equal(syncBody.user, expectedUser);

  const missing = await fetch(`${base}/api/does-not-exist`, {
    headers: { Cookie: cookie },
  });
  assert.equal(missing.status, 404);

  const loginWhileSignedIn = await fetch(`${base}/login`, {
    headers: { Cookie: cookie },
    redirect: 'manual',
  });
  assert.equal(loginWhileSignedIn.status, 302);
  assert.equal(loginWhileSignedIn.headers.get('location'), '/');

  const appEntry = await fetch(`${base}/api/login`, {
    headers: { Accept: 'text/html', Cookie: cookie },
  });
  assert.equal(appEntry.status, 200);
  assert.match(appEntry.headers.get('content-type') ?? '', /text\/html/);
  assert.match(appEntry.headers.get('cache-control') ?? '', /no-store/);
  assert.match(await appEntry.text(), /id="root"/);
}

// Forged cookie is rejected.
{
  const forged = `${cookie}tampered`;
  const response = await fetch(`${base}/api/sync/docs`, {
    headers: { Cookie: forged },
  });
  assert.equal(response.status, 401);
}

// Logout clears the cookie.
{
  const response = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: '{}',
  });
  assert.equal(response.status, 200);
  const setCookie = response.headers.getSetCookie().join('\n');
  assert.match(setCookie, /rekha_session=;/);
  assert.match(setCookie, /Max-Age=0/);

  const after = await fetch(`${base}/api/sync/docs`, {
    headers: { Cookie: cookieFrom(response) || 'rekha_session=' },
  });
  assert.equal(after.status, 401);
}

// Ten failures lock the IP; another IP can still sign in.
{
  const lockedIp = `test-${runId}-lock`;
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const response = await login(`wrong-${attempt}`, lockedIp);
    assert.equal(response.status, 401, `attempt ${attempt} should be 401`);
  }

  const locked = await login(password, lockedIp);
  assert.equal(locked.status, 429);
  const body = await locked.json();
  assert.equal(body.code, 'too_many_attempts');
  assert.match(body.message, /Too many attempts/);
  const retryAfter = Number(locked.headers.get('retry-after'));
  assert.ok(Number.isFinite(retryAfter) && retryAfter > 0, 'Retry-After header');

  const other = await login(password, `test-${runId}-other`);
  assert.equal(other.status, 200);
}

console.log('Own-login HTTP flow passed');
