import assert from 'node:assert/strict';
import {
  SESSION_COOKIE,
  SESSION_RENEW_BEFORE_SECONDS,
  SESSION_TTL_SECONDS,
  authConfigured,
  clearSessionCookie,
  devBypassAvailable,
  fromBase64Url,
  hashPassword,
  ownerIdentity,
  parsePasswordHash,
  readCookie,
  resolveAuth,
  sessionCookie,
  sessionNeedsRenewal,
  signSession,
  toBase64Url,
  verifyPassword,
  verifySession,
} from '../worker/auth.ts';
import { loginPageHtml } from '../worker/loginPage.ts';

assert.ok(loginPageHtml({ configured: true, nonce: 'n' }).includes("window.location.replace('/api/login')"));

const bytes = new Uint8Array([0, 1, 2, 251, 252, 253, 254, 255, 62, 63]);
assert.deepEqual(Array.from(fromBase64Url(toBase64Url(bytes))), Array.from(bytes));

const fixedSalt = new Uint8Array(16).fill(7);
const encoded = await hashPassword('correct horse battery staple', {
  salt: fixedSalt,
  iterations: 1_000,
});
assert.match(encoded, /^pbkdf2-sha256\$1000\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
assert.equal(encoded, await hashPassword('correct horse battery staple', {
  salt: fixedSalt,
  iterations: 1_000,
}));
assert.notEqual(encoded, await hashPassword('wrong password', {
  salt: fixedSalt,
  iterations: 1_000,
}));

const parsed = parsePasswordHash(encoded);
assert.equal(parsed?.iterations, 1_000);
assert.equal(parsed?.salt.byteLength, 16);
assert.equal(parsed?.hash.byteLength, 32);

assert.equal(await verifyPassword('correct horse battery staple', encoded), true);
assert.equal(await verifyPassword('wrong password', encoded), false);
assert.equal(await verifyPassword('anything', `${encoded.slice(0, -2)}aa`), false);
assert.equal(await verifyPassword('anything', 'not-a-hash'), false);
assert.equal(await verifyPassword('anything', 'pbkdf2-sha256$0$aaaa$bbbb'), false);
assert.equal(await verifyPassword('anything', 'pbkdf2-sha256$1000$!!!!$bbbb'), false);
assert.equal(parsePasswordHash('pbkdf2-sha256$1000$c2FsdA$AAAA'), null);
assert.equal(parsePasswordHash(encoded.replace('$1000$', '$100001$')), null);
assert.notEqual(parsePasswordHash(encoded.replace('$1000$', '$100000$')), null);

const defaultHash = await hashPassword('a long enough owner passphrase');
assert.match(defaultHash, /^pbkdf2-sha256\$100000\$/);
assert.equal(await verifyPassword('a long enough owner passphrase', defaultHash), true);

const secret = 'test-secret-value';
const now = 1_700_000_000;
const token = await signSession(secret, 'owner', { now, ttlSeconds: 600 });
const decoded = await verifySession(secret, token, now);
assert.deepEqual(decoded, { sub: 'owner', iat: now, exp: now + 600 });

const [body, signature] = token.split('.');
const tamperedBody = await signSession(secret, 'another-user', { now, ttlSeconds: 600 });

assert.equal(await verifySession(secret, `${tamperedBody.split('.')[0]}.${signature}`, now), null);
assert.equal(await verifySession('other-secret', token, now), null);
assert.equal(await verifySession(secret, `${body}.${signature.slice(0, -2)}aa`, now), null);
assert.equal(await verifySession(secret, token, now + 600), null);
assert.equal(await verifySession(secret, 'not-a-token', now), null);
assert.equal(
  await verifySession(secret, await signSession(secret, 'owner', { now: now + 120, ttlSeconds: 600 }), now),
  null,
);

const defaultToken = await signSession(secret, 'owner', { now });
const defaultPayload = await verifySession(secret, defaultToken, now);
assert.equal(defaultPayload?.exp, now + SESSION_TTL_SECONDS);

assert.equal(
  sessionNeedsRenewal({ sub: 'owner', iat: now, exp: now + SESSION_RENEW_BEFORE_SECONDS }, now),
  false,
);
assert.equal(
  sessionNeedsRenewal({ sub: 'owner', iat: now, exp: now + SESSION_RENEW_BEFORE_SECONDS - 1 }, now),
  true,
);

const cookieHeader = `other=1; ${SESSION_COOKIE}=${token}; theme=dark`;
assert.equal(readCookie(cookieHeader, SESSION_COOKIE), token);
assert.equal(readCookie(`other=1; ${SESSION_COOKIE}=`, SESSION_COOKIE), null);
assert.equal(readCookie(null, SESSION_COOKIE), null);

const secureCookie = sessionCookie(token, { secure: true });
assert.match(secureCookie, /HttpOnly/);
assert.match(secureCookie, /SameSite=Lax/);
assert.match(secureCookie, /Max-Age=2592000/);
assert.match(secureCookie, /; Secure$/);
assert.equal(readCookie(secureCookie, SESSION_COOKIE), token);
assert.equal(sessionCookie(token, { secure: false }).includes('Secure'), false);

const cleared = clearSessionCookie(true);
assert.match(cleared, /^rekha_session=;/);
assert.match(cleared, /Max-Age=0/);
assert.match(cleared, /; Secure$/);

assert.equal(authConfigured({}), false);
assert.equal(authConfigured({ AUTH_PASSWORD_HASH: encoded }), false);
assert.equal(authConfigured({ AUTH_PASSWORD_HASH: 'not-a-hash', AUTH_SECRET: 'secret' }), false);
assert.equal(authConfigured({ AUTH_PASSWORD_HASH: encoded, AUTH_SECRET: 'secret' }), true);

assert.equal(ownerIdentity({}), 'owner');
assert.equal(ownerIdentity({ AUTH_OWNER: '  User@Example.com ' }), 'user@example.com');

const prodUrl = 'https://rekha.example.com/api/bars';
const configuredEnv = {
  AUTH_PASSWORD_HASH: encoded,
  AUTH_SECRET: secret,
  AUTH_OWNER: 'User@Example.com',
};

const authRequest = (url, cookie) =>
  new Request(url, {
    headers: cookie ? { Cookie: cookie } : {},
  });

assert.equal(await resolveAuth(authRequest(prodUrl), {}), null);
assert.equal(
  await resolveAuth(authRequest(prodUrl), { AUTH_PASSWORD_HASH: encoded, AUTH_SECRET: secret }),
  null,
);

const ownerToken = await signSession(secret, 'user@example.com', {
  now: Math.floor(Date.now() / 1_000),
});
const sessionIdentity = await resolveAuth(
  authRequest(prodUrl, `${SESSION_COOKIE}=${ownerToken}`),
  configuredEnv,
);
assert.equal(sessionIdentity?.user, 'user@example.com');
assert.equal(sessionIdentity?.via, 'session');

const wrongOwnerToken = await signSession(secret, 'someone@example.com', {
  now: Math.floor(Date.now() / 1_000),
});
assert.equal(
  await resolveAuth(
    authRequest(prodUrl, `${SESSION_COOKIE}=${wrongOwnerToken}`),
    configuredEnv,
  ),
  null,
);
assert.equal(
  await resolveAuth(
    authRequest(prodUrl, `${SESSION_COOKIE}=${ownerToken}`),
    { ...configuredEnv, AUTH_SECRET: 'rotated-secret' },
  ),
  null,
);

const localIdentity = await resolveAuth(authRequest('http://localhost:5173/'), {});
assert.equal(localIdentity?.user, 'local-dev');
assert.equal(localIdentity?.via, 'dev');

const namedLocal = await resolveAuth(authRequest('http://127.0.0.1:8787/'), {
  SYNC_DEV_USER: 'DevUser',
});
assert.equal(namedLocal?.user, 'devuser');

assert.equal(
  await resolveAuth(authRequest('http://localhost:5173/'), configuredEnv),
  null,
);
assert.equal(
  (await resolveAuth(authRequest('http://localhost:5173/', `${SESSION_COOKIE}=${ownerToken}`), configuredEnv))?.user,
  'user@example.com',
);

assert.equal(
  (await resolveAuth(authRequest('http://example.com/'), { SYNC_DEV_USER: 'local-dev' }))?.user,
  'local-dev',
);
assert.equal(
  await resolveAuth(authRequest('https://example.com/'), { SYNC_DEV_USER: 'local-dev' }),
  null,
);

assert.equal(devBypassAvailable(new URL('http://localhost:8787/'), {}), true);
assert.equal(devBypassAvailable(new URL(prodUrl), {}), false);
assert.equal(devBypassAvailable(new URL(prodUrl), configuredEnv), false);
assert.equal(devBypassAvailable(new URL(prodUrl), { ...configuredEnv, SYNC_DEV_USER: 'x' }), false);

const configuredPage = loginPageHtml({ configured: true, nonce: 'abc123' });
assert.equal(configuredPage.includes('not configured'), false);
assert.equal(configuredPage.includes('nonce="abc123"'), true);
assert.equal(configuredPage.includes('required autofocus>'), true);
assert.equal(configuredPage.includes('Cloudflare Access'), false);

const unconfiguredPage = loginPageHtml({ configured: false, nonce: 'abc123' });
assert.equal(unconfiguredPage.includes('not configured'), true);
assert.equal(unconfiguredPage.includes('required autofocus disabled>'), true);

console.log('Own-login auth helpers passed');
