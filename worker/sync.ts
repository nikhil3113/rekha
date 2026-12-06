import { DurableObject } from 'cloudflare:workers';
import {
  accessIdentity,
  clearAccessKeyCache,
  getAccessKeys,
  normalizeIssuer,
  verifyAccessJwt,
} from './access';
import { jsonResponse } from './upstox';
import type { Env } from './types';

/**
 * Cross-device drawings and wishlist sync.
 *
 * One Durable Object per signed-in person keeps every document in SQLite.
 * The worker in front of it only decides who is asking, from the Cloudflare
 * Access identity; the object itself never sees another person's data.
 */

const MAX_KEY_LENGTH = 300;
const MAX_VALUE_BYTES = 512 * 1024;

type DocumentRow = {
  key: string;
  value: string;
  version: number;
  updated_at: number;
};

type DocumentRecord = {
  key: string;
  value: string;
  version: number;
  updatedAt: number;
};

type WriteBody = {
  value?: unknown;
  baseVersion?: unknown;
  force?: unknown;
};

function record(row: DocumentRow): DocumentRecord {
  return {
    key: row.key,
    value: row.value,
    version: row.version,
    updatedAt: row.updated_at,
  };
}

function keyParam(url: URL): string | null {
  const key = url.searchParams.get('key');
  if (key === null) return null;
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > MAX_KEY_LENGTH) return null;
  // Control characters cannot name a document; everything else survives
  // encodeURIComponent, including spaces in an instrument symbol.
  for (const char of trimmed) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return null;
  }
  return trimmed;
}

function firstRow(cursor: SqlStorageCursor<DocumentRow>): DocumentRow | undefined {
  return cursor.toArray()[0];
}

export class SyncRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS documents (
         key TEXT PRIMARY KEY,
         value TEXT NOT NULL,
         version INTEGER NOT NULL,
         updated_at INTEGER NOT NULL
       );
       CREATE TABLE IF NOT EXISTS meta (
         id INTEGER PRIMARY KEY CHECK (id = 1),
         next_version INTEGER NOT NULL
       );
       INSERT OR IGNORE INTO meta (id, next_version) VALUES (1, 1);`,
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const user = request.headers.get('x-rekha-sync-user') ?? 'unknown';
    const path = url.pathname.replace(/\/+$/, '');

    if (path.endsWith('/docs') && request.method === 'GET') {
      return this.listDocuments(url, user);
    }

    if (path.endsWith('/doc') && request.method === 'GET') {
      return this.getDocument(url, user);
    }

    if (path.endsWith('/doc') && request.method === 'PUT') {
      return this.putDocument(request, url, user);
    }

    if (path.endsWith('/doc') && request.method === 'DELETE') {
      return this.deleteDocument(url, user);
    }

    return jsonResponse(
      { status: 'error', message: 'Sync route not found' },
      404,
    );
  }

  private listDocuments(url: URL, user: string): Response {
    const prefix = (url.searchParams.get('prefix') ?? '').slice(0, MAX_KEY_LENGTH);
    const rows = prefix
      ? this.ctx.storage.sql
          .exec<DocumentRow>(
            `SELECT key, value, version, updated_at
               FROM documents
              WHERE substr(key, 1, ?) = ?
              ORDER BY key`,
            prefix.length,
            prefix,
          )
          .toArray()
      : this.ctx.storage.sql
          .exec<DocumentRow>(
            `SELECT key, value, version, updated_at
               FROM documents
              ORDER BY key`,
          )
          .toArray();

    return jsonResponse({ status: 'ok', user, docs: rows.map(record) });
  }

  private getDocument(url: URL, user: string): Response {
    const key = keyParam(url);
    if (!key) {
      return jsonResponse(
        { status: 'error', message: 'A valid key is required' },
        400,
      );
    }

    const row = firstRow(
      this.ctx.storage.sql.exec<DocumentRow>(
        'SELECT key, value, version, updated_at FROM documents WHERE key = ?',
        key,
      ),
    );

    if (!row) {
      // A missing key is a normal answer for a new instrument, not an error;
      // returning 200 keeps the browser console clean on first open.
      return jsonResponse({ status: 'missing', user, doc: null });
    }

    return jsonResponse({ status: 'ok', user, doc: record(row) });
  }

  private async putDocument(
    request: Request,
    url: URL,
    user: string,
  ): Promise<Response> {
    const key = keyParam(url);
    if (!key) {
      return jsonResponse(
        { status: 'error', message: 'A valid key is required' },
        400,
      );
    }

    const contentType = request.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return jsonResponse(
        { status: 'error', message: 'Content-Type must be application/json' },
        415,
      );
    }

    let body: WriteBody;
    try {
      body = (await request.json()) as WriteBody;
    } catch {
      return jsonResponse(
        { status: 'error', message: 'The request body must be JSON' },
        400,
      );
    }

    if (typeof body.value !== 'string') {
      return jsonResponse(
        { status: 'error', message: 'value must be a string' },
        400,
      );
    }

    if (new TextEncoder().encode(body.value).byteLength > MAX_VALUE_BYTES) {
      return jsonResponse(
        { status: 'error', message: 'Document is too large' },
        413,
      );
    }

    const baseVersion =
      typeof body.baseVersion === 'number' &&
      Number.isSafeInteger(body.baseVersion) &&
      body.baseVersion >= 0
        ? body.baseVersion
        : null;
    const force = body.force === true;

    const outcome = this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      const existing = firstRow(
        sql.exec<DocumentRow>(
          'SELECT key, value, version, updated_at FROM documents WHERE key = ?',
          key,
        ),
      );

      if (
        !force &&
        baseVersion !== null &&
        (existing?.version ?? 0) !== baseVersion
      ) {
        return {
          conflict: true as const,
          doc: existing ? record(existing) : null,
        };
      }

      const next = sql
        .exec<{ next_version: number }>(
          'SELECT next_version FROM meta WHERE id = 1',
        )
        .one().next_version;
      const now = Date.now();

      sql.exec('UPDATE meta SET next_version = ? WHERE id = 1', next + 1);
      sql.exec(
        `INSERT INTO documents (key, value, version, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           version = excluded.version,
           updated_at = excluded.updated_at`,
        key,
        body.value,
        next,
        now,
      );

      return {
        conflict: false as const,
        doc: { key, value: body.value, version: next, updatedAt: now },
      };
    });

    if (outcome.conflict) {
      return jsonResponse(
        { status: 'conflict', user, doc: outcome.doc },
        409,
      );
    }

    return jsonResponse({ status: 'ok', user, doc: outcome.doc });
  }

  private deleteDocument(url: URL, user: string): Response {
    const key = keyParam(url);
    if (!key) {
      return jsonResponse(
        { status: 'error', message: 'A valid key is required' },
        400,
      );
    }

    const rawVersion = url.searchParams.get('baseVersion');
    const baseVersion =
      rawVersion === null ? null : Number.parseInt(rawVersion, 10);
    const expected =
      baseVersion !== null && Number.isSafeInteger(baseVersion) && baseVersion >= 0
        ? baseVersion
        : null;
    const force = url.searchParams.get('force') === 'true';

    const outcome = this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      const existing = firstRow(
        sql.exec<DocumentRow>(
          'SELECT key, value, version, updated_at FROM documents WHERE key = ?',
          key,
        ),
      );

      if (
        !force &&
        expected !== null &&
        (existing?.version ?? 0) !== expected
      ) {
        return {
          conflict: true as const,
          doc: existing ? record(existing) : null,
        };
      }

      if (!existing) return { conflict: false as const, deleted: false };

      sql.exec('DELETE FROM documents WHERE key = ?', key);
      return { conflict: false as const, deleted: true };
    });

    if (outcome.conflict) {
      return jsonResponse(
        { status: 'conflict', user, doc: outcome.doc },
        409,
      );
    }

    return jsonResponse({ status: 'ok', user, deleted: outcome.deleted });
  }
}

function isLocalHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === '0.0.0.0' ||
    hostname.endsWith('.localhost')
  );
}

/**
 * The identity sync belongs to, or null when this deployment cannot offer it.
 * Production identity comes from Cloudflare Access; a local `wrangler dev` has
 * no Access layer, so `SYNC_DEV_USER` supplies one.
 */
/** Whether this deployment has enough configuration to attempt sync. */
export function syncConfigured(request: Request, env: Env): boolean {
  const url = new URL(request.url);
  const devUser = env.SYNC_DEV_USER?.trim();
  if (isLocalHost(url.hostname)) return true;
  if (url.protocol === 'http:' && devUser) return true;
  return Boolean(env.ACCESS_TEAM_DOMAIN?.trim() && env.ACCESS_AUDIENCE?.trim());
}

export async function resolveSyncUser(
  request: Request,
  env: Env,
): Promise<string | null> {
  const url = new URL(request.url);
  const devUser = env.SYNC_DEV_USER?.trim().toLowerCase();

  // Wrangler rewrites a local request to the configured route, so the host
  // alone cannot tell dev from production. `SYNC_DEV_USER` belongs in
  // .dev.vars (local only); it is never set on the deployed Worker.
  if (isLocalHost(url.hostname)) return devUser || 'local-dev';
  if (url.protocol === 'http:' && devUser) return devUser;

  const teamDomain = env.ACCESS_TEAM_DOMAIN?.trim();
  const audience = env.ACCESS_AUDIENCE?.trim();
  if (!teamDomain || !audience) return null;

  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) return null;

  const issuer = normalizeIssuer(teamDomain);

  try {
    let claims = await verifyAccessJwt(token, await getAccessKeys(issuer), {
      audience,
      issuer,
    });

    if (!claims) {
      // A key may have rotated since the cached set was fetched. Refresh once.
      clearAccessKeyCache();
      claims = await verifyAccessJwt(token, await getAccessKeys(issuer), {
        audience,
        issuer,
      });
    }

    return claims ? accessIdentity(claims) : null;
  } catch (error) {
    console.warn('Access JWT verification failed', error);
    return null;
  }
}

/** The public sync entrance. */
export async function handleSync(
  request: Request,
  env: Env,
): Promise<Response> {
  const user = await resolveSyncUser(request, env);

  if (!user) {
    return jsonResponse(
      {
        status: 'error',
        code: 'sync_unauthorized',
        message:
          'Sync needs a Cloudflare Access sign-in. The chart remains available locally.',
      },
      401,
    );
  }

  // A write has to be JSON: that alone needs a CORS preflight from another
  // origin, which this Worker never answers, and a form cannot send it. The
  // Origin header itself is not compared because a dev proxy (and some Access
  // setups) rewrite the host the Worker sees.
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const contentType = request.headers.get('content-type') ?? '';
    if (
      (request.method === 'PUT' || request.method === 'POST') &&
      !contentType.toLowerCase().includes('application/json')
    ) {
      return jsonResponse(
        { status: 'error', message: 'Content-Type must be application/json' },
        415,
      );
    }
  }

  const stub = env.SYNC.getByName(user);
  const headers = new Headers(request.headers);
  headers.set('x-rekha-sync-user', user);

  return stub.fetch(
    new Request(request, {
      headers,
    }),
  );
}
