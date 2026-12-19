import { noteSyncFailure, noteSyncSuccess } from './status';

export type SyncDocument = {
  key: string;
  value: string;
  version: number;
  updatedAt: number;
};

export class SyncUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncUnavailableError';
  }
}

export class SyncNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncNetworkError';
  }
}

export class SyncConflictError extends Error {
  readonly doc: SyncDocument | null;

  constructor(doc: SyncDocument | null) {
    super('The saved copy changed on another device');
    this.name = 'SyncConflictError';
    this.doc = doc;
  }
}

type SyncErrorBody = {
  status?: string;
  message?: string;
  code?: string;
  doc?: SyncDocument | null;
  docs?: SyncDocument[];
  user?: string;
};

type SyncWriteBody = {
  value: string;
  baseVersion?: number | null;
  force?: boolean;
};

type SyncDeleteBody = {
  deleted?: boolean;
  doc?: SyncDocument | null;
};

type SyncAvailability = 'enabled' | 'disabled' | 'unknown';

let availability: SyncAvailability = 'unknown';
let probe: Promise<SyncAvailability> | null = null;
let probedAt = 0;

function endpoint(path: string): string {
  return `/api/sync${path}`;
}

/**
 * Ask the Worker whether this deployment has a sync identity. The health
 * route is cheap and works without a session, so an unprotected local preview
 * shows "Local only" instead of logging a 401 on every open.
 */
export async function getSyncAvailability(): Promise<SyncAvailability> {
  if (availability !== 'unknown') return availability;
  if (probe) return probe;
  if (Date.now() - probedAt < 5_000) return 'unknown';

  probedAt = Date.now();
  probe = (async (): Promise<SyncAvailability> => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 8_000);

    try {
      const response = await fetch('/api/health', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) return 'unknown';

      const body = (await response.json()) as { sync?: unknown };
      const result: SyncAvailability = body.sync === true ? 'enabled' : 'disabled';
      availability = result;
      return result;
    } catch {
      return 'unknown';
    } finally {
      globalThis.clearTimeout(timer);
      probe = null;
    }
  })();

  return probe;
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as SyncErrorBody;
    return body.message ?? `Sync failed (${response.status})`;
  } catch {
    return `Sync failed (${response.status})`;
  }
}

async function request<T>(
  path: string,
  init: RequestInit,
  signal?: AbortSignal,
  allow404 = false,
): Promise<T> {
  const available = await getSyncAvailability();
  if (available === 'disabled') {
    const error = new SyncUnavailableError(
      'Sync is not configured on this deployment. Changes stay on this device.',
    );
    noteSyncFailure(error);
    throw error;
  }
  if (available === 'unknown') {
    const error = new SyncNetworkError(
      'Sync is unreachable. Changes stay on this device and sync later.',
    );
    noteSyncFailure(error);
    throw error;
  }

  let response: Response;
  let timedOut = false;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 15_000);
  const forwardAbort = () => controller.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });

  try {
    response = await fetch(endpoint(path), {
      ...init,
      signal: controller.signal,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
  } catch (error) {
    if (
      error instanceof DOMException &&
      error.name === 'AbortError' &&
      !timedOut
    ) {
      throw error;
    }

    const failure = new SyncNetworkError(
      'Sync is unreachable. Changes stay on this device and sync later.',
    );
    noteSyncFailure(failure);
    throw failure;
  } finally {
    globalThis.clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }

  if (response.status === 401) {
    const message = await readError(response);
    const unavailable = new SyncUnavailableError(message);
    noteSyncFailure(unavailable);
    throw unavailable;
  }

  if (response.status === 409) {
    const body = (await response.json().catch(() => null)) as SyncErrorBody | null;
    throw new SyncConflictError(body?.doc ?? null);
  }

  if (response.status === 404 && allow404) {
    return (await response.json().catch(() => null)) as T;
  }

  if (!response.ok) {
    const message = await readError(response);
    const failure = new Error(message);
    noteSyncFailure(failure);
    throw failure;
  }

  const body = (await response.json()) as T;
  return body;
}

export async function listSyncDocuments(
  prefix = '',
  signal?: AbortSignal,
): Promise<{ user: string | null; docs: SyncDocument[] }> {
  const query = prefix ? `?prefix=${encodeURIComponent(prefix)}` : '';
  const body = await request<SyncErrorBody>(
    `/docs${query}`,
    { method: 'GET' },
    signal,
  );
  noteSyncSuccess();
  return {
    user: typeof body.user === 'string' ? body.user : null,
    docs: Array.isArray(body.docs) ? body.docs : [],
  };
}

export async function getSyncDocument(
  key: string,
  signal?: AbortSignal,
): Promise<SyncDocument | null> {
  const body = await request<SyncErrorBody>(
    `/doc?key=${encodeURIComponent(key)}`,
    { method: 'GET' },
    signal,
    true,
  );
  return body.doc ?? null;
}

export async function putSyncDocument(
  key: string,
  body: SyncWriteBody,
  signal?: AbortSignal,
): Promise<SyncDocument> {
  const response = await request<SyncErrorBody>(
    `/doc?key=${encodeURIComponent(key)}`,
    {
      method: 'PUT',
      body: JSON.stringify(body),
    },
    signal,
  );

  if (!response.doc) throw new Error('The sync server returned no document');
  noteSyncSuccess();
  return response.doc;
}

export async function deleteSyncDocument(
  key: string,
  baseVersion: number | null,
  signal?: AbortSignal,
): Promise<boolean> {
  const params = new URLSearchParams();
  if (baseVersion !== null) params.set('baseVersion', String(baseVersion));
  const query = params.size > 0 ? `&${params.toString()}` : '';
  const body = await request<SyncErrorBody & SyncDeleteBody>(
    `/doc?key=${encodeURIComponent(key)}${query}`,
    { method: 'DELETE' },
    signal,
  );
  noteSyncSuccess();
  return body.deleted === true;
}
