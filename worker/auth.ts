/**
 * Own login primitives: password hashing, session cookies and identity
 * resolution. Cloudflare Access is not involved; the Worker is the gate.
 *
 * Everything here is pure WebCrypto so it runs both in the Worker and in
 * plain Node for tests.
 */

export const SESSION_COOKIE = 'rekha_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
export const SESSION_RENEW_BEFORE_SECONDS = 15 * 24 * 60 * 60;

const HASH_PREFIX = 'pbkdf2-sha256';
// Workers' WebCrypto PBKDF2 ceiling is 100,000 iterations. Keep the default
// and the parser cap aligned so a configured hash can actually be verified.
const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BYTES = 32;
const MAX_ITERATIONS = 100_000;

export type AuthEnv = {
  AUTH_PASSWORD_HASH?: string;
  AUTH_SECRET?: string;
  AUTH_OWNER?: string;
  SYNC_DEV_USER?: string;
};

export type SessionPayload = {
  sub: string;
  iat: number;
  exp: number;
};

export type AuthIdentity = {
  user: string;
  via: 'session' | 'dev';
  payload: SessionPayload | null;
};

export type ParsedPasswordHash = {
  iterations: number;
  salt: Uint8Array;
  hash: Uint8Array;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function timingSafeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  let diff = 0;
  for (let index = 0; index < left.byteLength; index += 1) {
    diff |= left[index] ^ right[index];
  }
  return diff === 0;
}

export function parsePasswordHash(encoded: string): ParsedPasswordHash | null {
  const parts = encoded.trim().split('$');
  if (parts.length !== 4 || parts[0] !== HASH_PREFIX) return null;

  const iterations = Number(parts[1]);
  if (
    !Number.isSafeInteger(iterations) ||
    iterations < 1 ||
    iterations > MAX_ITERATIONS
  ) {
    return null;
  }

  try {
    const salt = fromBase64Url(parts[2]);
    const hash = fromBase64Url(parts[3]);
    if (salt.byteLength < 8 || hash.byteLength !== HASH_BYTES) return null;
    return { iterations, salt, hash };
  } catch {
    return null;
  }
}

async function derivePassword(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: salt as BufferSource,
      iterations,
    },
    material,
    HASH_BYTES * 8,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(
  password: string,
  options: { salt?: Uint8Array; iterations?: number } = {},
): Promise<string> {
  const salt =
    options.salt ?? crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iterations = options.iterations ?? PBKDF2_ITERATIONS;
  const hash = await derivePassword(password, salt, iterations);
  return `${HASH_PREFIX}$${iterations}$${toBase64Url(salt)}$${toBase64Url(hash)}`;
}

export async function verifyPassword(
  password: string,
  encoded: string,
): Promise<boolean> {
  const parsed = parsePasswordHash(encoded);
  if (!parsed) return false;
  const actual = await derivePassword(password, parsed.salt, parsed.iterations);
  return timingSafeEqual(actual, parsed.hash);
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signSession(
  secret: string,
  user: string,
  options: { now?: number; ttlSeconds?: number } = {},
): Promise<string> {
  const now = options.now ?? Math.floor(Date.now() / 1_000);
  const ttlSeconds = options.ttlSeconds ?? SESSION_TTL_SECONDS;
  const payload: SessionPayload = {
    sub: user,
    iat: now,
    exp: now + ttlSeconds,
  };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(secret),
    encoder.encode(body),
  );
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifySession(
  secret: string,
  token: string,
  now = Math.floor(Date.now() / 1_000),
): Promise<SessionPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

  let payload: unknown;
  try {
    const valid = await crypto.subtle.verify(
      'HMAC',
      await hmacKey(secret),
      fromBase64Url(parts[1]) as BufferSource,
      encoder.encode(parts[0]),
    );
    if (!valid) return null;
    payload = JSON.parse(decoder.decode(fromBase64Url(parts[0]))) as unknown;
  } catch {
    return null;
  }

  if (!payload || typeof payload !== 'object') return null;
  const claims = payload as Partial<SessionPayload>;
  if (typeof claims.sub !== 'string' || !claims.sub.trim()) return null;
  if (typeof claims.iat !== 'number' || !Number.isFinite(claims.iat)) return null;
  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) return null;
  if (claims.exp <= now) return null;
  if (claims.iat > now + 60) return null;

  return { sub: claims.sub.trim(), iat: claims.iat, exp: claims.exp };
}

export function sessionNeedsRenewal(
  payload: SessionPayload,
  now = Math.floor(Date.now() / 1_000),
): boolean {
  return payload.exp - now < SESSION_RENEW_BEFORE_SECONDS;
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    if (value) return value;
  }
  return null;
}

export function sessionCookie(
  token: string,
  options: { secure: boolean; maxAge?: number },
): string {
  const maxAge = options.maxAge ?? SESSION_TTL_SECONDS;
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${options.secure ? '; Secure' : ''}`;
}

export function clearSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

export function authConfigured(env: AuthEnv): boolean {
  const hash = env.AUTH_PASSWORD_HASH?.trim();
  const secret = env.AUTH_SECRET?.trim();
  if (!hash || !secret) return false;
  return parsePasswordHash(hash) !== null;
}

export function ownerIdentity(env: Pick<AuthEnv, 'AUTH_OWNER'>): string {
  const owner = env.AUTH_OWNER?.trim();
  return (owner || 'owner').toLowerCase();
}

export function isLocalHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === '0.0.0.0' ||
    hostname.endsWith('.localhost')
  );
}

/**
 * Local `wrangler dev` has no login configured by default. When login secrets
 * are absent, local requests run as SYNC_DEV_USER (or `local-dev`) so tests
 * and local development keep working without a sign-in. Once the login
 * secrets are configured, the real login is enforced everywhere.
 */
export function devBypassAvailable(url: URL, env: AuthEnv): boolean {
  if (authConfigured(env)) return false;
  if (isLocalHost(url.hostname)) return true;
  return url.protocol === 'http:' && Boolean(env.SYNC_DEV_USER?.trim());
}

function devUser(env: AuthEnv): string {
  return (env.SYNC_DEV_USER?.trim() || 'local-dev').toLowerCase();
}

export async function resolveAuth(
  request: Request,
  env: AuthEnv,
): Promise<AuthIdentity | null> {
  const url = new URL(request.url);

  if (authConfigured(env)) {
    const secret = env.AUTH_SECRET?.trim();
    const token = readCookie(request.headers.get('cookie'), SESSION_COOKIE);
    if (!secret || !token) return null;

    const payload = await verifySession(secret, token);
    if (!payload) return null;
    if (payload.sub !== ownerIdentity(env)) return null;

    return { user: payload.sub, via: 'session', payload };
  }

  if (isLocalHost(url.hostname)) {
    return { user: devUser(env), via: 'dev', payload: null };
  }

  if (url.protocol === 'http:' && env.SYNC_DEV_USER?.trim()) {
    return { user: devUser(env), via: 'dev', payload: null };
  }

  return null;
}
