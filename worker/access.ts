/**
 * Cloudflare Access application-token verification.
 *
 * The Access headers in front of a Worker are only trustworthy when every
 * route reaches the Worker through Access. This verifier makes the Worker
 * itself decide: RS256 signature against the team's published keys, plus the
 * application audience, issuer and token lifetime.
 */

export type AccessClaims = {
  aud?: string | string[];
  email?: string;
  common_name?: string;
  sub?: string;
  iss?: string;
  exp?: number;
  iat?: number;
  nbf?: number;
  type?: string;
};

type JwtHeader = {
  alg?: string;
  kid?: string;
};

export type AccessKey = JsonWebKey & { kid?: string };

const KEY_TTL_MS = 60 * 60 * 1000;
const keyCache = new Map<string, { keys: AccessKey[]; expires: number }>();
const pendingKeys = new Map<string, Promise<AccessKey[]>>();

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function decodeJson<T>(value: string): T {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as T;
}

export function normalizeIssuer(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export async function verifyAccessJwt(
  token: string,
  keys: readonly AccessKey[],
  options: { audience: string; issuer: string; now?: number },
): Promise<AccessClaims | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  let header: JwtHeader;
  let claims: AccessClaims;
  try {
    header = decodeJson<JwtHeader>(encodedHeader);
    claims = decodeJson<AccessClaims>(encodedPayload);
  } catch {
    return null;
  }

  if (header.alg !== 'RS256') return null;

  const key =
    keys.find((candidate) => candidate.kid === header.kid) ?? keys[0];
  if (!key) return null;

  try {
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      key,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      decodeBase64Url(encodedSignature),
      new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
    );
    if (!valid) return null;
  } catch {
    return null;
  }

  const now = options.now ?? Math.floor(Date.now() / 1_000);
  if (typeof claims.exp !== 'number' || claims.exp + 60 <= now) return null;
  if (typeof claims.nbf === 'number' && claims.nbf > now + 60) return null;
  if (claims.iss !== options.issuer) return null;

  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audience.includes(options.audience)) return null;

  return claims;
}

export async function getAccessKeys(issuer: string): Promise<AccessKey[]> {
  const cached = keyCache.get(issuer);
  if (cached && cached.expires > Date.now()) return cached.keys;

  const pending = pendingKeys.get(issuer);
  if (pending) return pending;

  const request = (async (): Promise<AccessKey[]> => {
    const response = await fetch(`${issuer}/cdn-cgi/access/certs`, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`Access certificates request failed (${response.status})`);
    }

    const body = (await response.json()) as { keys?: AccessKey[] };
    if (!Array.isArray(body.keys) || body.keys.length === 0) {
      throw new Error('Access certificates response contained no keys');
    }

    keyCache.set(issuer, {
      keys: body.keys,
      expires: Date.now() + KEY_TTL_MS,
    });
    return body.keys;
  })().finally(() => {
    pendingKeys.delete(issuer);
  });

  pendingKeys.set(issuer, request);
  return request;
}

export function clearAccessKeyCache(): void {
  keyCache.clear();
  pendingKeys.clear();
}

export function accessIdentity(claims: AccessClaims): string | null {
  const identity = claims.email || claims.common_name || claims.sub;
  return typeof identity === 'string' && identity.trim()
    ? identity.trim().toLowerCase()
    : null;
}
