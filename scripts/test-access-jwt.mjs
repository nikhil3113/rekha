import assert from 'node:assert/strict';
import {
  accessIdentity,
  normalizeIssuer,
  verifyAccessJwt,
} from '../worker/access.ts';

const { subtle } = globalThis.crypto;
const encoder = new TextEncoder();
const issuer = 'https://team.cloudflareaccess.com';
const audience = 'test-audience';
const now = Math.floor(Date.now() / 1_000);

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

const keyPair = await subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256',
  },
  true,
  ['sign', 'verify'],
);
const jwk = await subtle.exportKey('jwk', keyPair.publicKey);
jwk.kid = 'test-key';

async function sign(header, payload) {
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(
    JSON.stringify(payload),
  )}`;
  const signature = await subtle.sign(
    'RSASSA-PKCS1-v1_5',
    keyPair.privateKey,
    encoder.encode(signingInput),
  );
  return `${signingInput}.${Buffer.from(signature).toString('base64url')}`;
}

const header = { alg: 'RS256', kid: 'test-key', typ: 'JWT' };
const userPayload = {
  aud: [audience],
  email: 'User@Example.com',
  exp: now + 300,
  iat: now,
  nbf: now - 1,
  iss: issuer,
  type: 'app',
  sub: 'user-1',
};

const userToken = await sign(header, userPayload);
const claims = await verifyAccessJwt(userToken, [jwk], {
  audience,
  issuer,
  now,
});
assert.equal(claims?.email, 'User@Example.com');
assert.equal(accessIdentity(claims), 'user@example.com');

const tampered = `${userToken.slice(0, -2)}aa`;
assert.equal(
  await verifyAccessJwt(tampered, [jwk], { audience, issuer, now }),
  null,
);

assert.equal(
  await verifyAccessJwt(userToken, [jwk], {
    audience: 'another-audience',
    issuer,
    now,
  }),
  null,
);

const expired = await sign(header, { ...userPayload, exp: now - 120 });
assert.equal(
  await verifyAccessJwt(expired, [jwk], { audience, issuer, now }),
  null,
);

const servicePayload = {
  aud: [audience],
  common_name: 'service-client-id.access',
  exp: now + 300,
  iat: now,
  iss: issuer,
  sub: '',
  type: 'app',
};
const serviceClaims = await verifyAccessJwt(
  await sign(header, servicePayload),
  [jwk],
  { audience, issuer, now },
);
assert.equal(accessIdentity(serviceClaims), 'service-client-id.access');

assert.equal(
  normalizeIssuer('team.cloudflareaccess.com/'),
  'https://team.cloudflareaccess.com',
);

console.log('Access JWT verification passed');
