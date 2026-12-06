import {
  WatchlistRepository,
  createIndexedDbWatchlistStorage,
  createMemoryWatchlistStorage,
  parseWatchlistCatalog,
  watchlistKey,
  type Watchlist,
  type WatchlistCatalog,
  type WatchlistEntry,
  type WatchlistOperationOptions,
  type WatchlistStorage,
  type WatchlistStore,
} from 'openalgo-charts/workspace';
import {
  SyncConflictError,
  getSyncDocument,
  putSyncDocument,
} from './client';
import { noteSyncFailure, noteSyncSuccess } from './status';

/**
 * The docked wishlist is a `WatchlistRepository` over IndexedDB. This wrapper
 * adds the network mirror: it hydrates from the sync store when the panel
 * opens, pushes each local change in the background, and merges lists by id
 * when two devices changed the same catalog.
 */

const NAMESPACE = 'wishlist';
const SERVER_KEY = 'wishlist';
const META_KEY = 'rekha:sync:wishlist:v1';
const PUSH_DELAY_MS = 600;
const RETRY_DELAY_MS = 10_000;
const PULL_THROTTLE_MS = 1_500;

type Meta = {
  version: number;
  text: string;
};

type LocalStorage = WatchlistStorage & {
  close?: () => Promise<void> | void;
};

function cloneCatalog(catalog: WatchlistCatalog): WatchlistCatalog {
  return JSON.parse(JSON.stringify(catalog)) as WatchlistCatalog;
}

function readMeta(): Meta | null {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const value = parsed as { version?: unknown; text?: unknown };
    if (
      typeof value.version === 'number' &&
      Number.isSafeInteger(value.version) &&
      typeof value.text === 'string'
    ) {
      return { version: value.version, text: value.text };
    }
  } catch {
    // Ignore a blocked or malformed local baseline.
  }
  return null;
}

function writeMeta(meta: Meta): void {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // The local catalog still survives; only the sync baseline is lost.
  }
}

function parseCatalog(text: string): WatchlistCatalog | null {
  try {
    return parseWatchlistCatalog(JSON.parse(text));
  } catch {
    return null;
  }
}

function mergeLists(left: Watchlist, right: Watchlist): Watchlist {
  const [newer, older] =
    left.updatedAt >= right.updatedAt ? [left, right] : [right, left];
  const seen = new Set(newer.entries.map(watchlistKey));
  const entries = [...newer.entries];

  for (const entry of older.entries) {
    const key = watchlistKey(entry);
    if (!seen.has(key)) {
      seen.add(key);
      entries.push(entry);
    }
  }

  return {
    id: newer.id,
    name: newer.name,
    entries,
    createdAt: Math.min(left.createdAt, right.createdAt),
    updatedAt: Math.max(left.updatedAt, right.updatedAt),
  };
}

function mergeCatalogs(
  left: WatchlistCatalog,
  right: WatchlistCatalog,
): WatchlistCatalog {
  const lists = left.lists.map((list) => ({ ...list, entries: [...list.entries] }));
  const byId = new Map(lists.map((list) => [list.id, list]));

  for (const list of right.lists) {
    const existing = byId.get(list.id);
    if (existing) {
      const merged = mergeLists(existing, list);
      lists[lists.indexOf(existing)] = merged;
      byId.set(merged.id, merged);
    } else {
      const copy = { ...list, entries: [...list.entries] };
      lists.push(copy);
      byId.set(copy.id, copy);
    }
  }

  const activeListId =
    (left.activeListId && byId.has(left.activeListId)
      ? left.activeListId
      : null) ??
    (right.activeListId && byId.has(right.activeListId)
      ? right.activeListId
      : null) ??
    lists[0]?.id ??
    null;

  return {
    version: 1,
    revision: Math.max(left.revision, right.revision),
    lists,
    activeListId,
  };
}

export class SyncedWatchlistStore implements WatchlistStore {
  private readonly local: LocalStorage;
  private readonly repo: WatchlistRepository;
  private readonly listeners = new Set<(catalog: WatchlistCatalog) => void>();
  private meta = readMeta();
  private pushTimer: number | undefined;
  private retryTimer: number | undefined;
  private lastPull = 0;
  private closed = false;
  private localChain: Promise<void> = Promise.resolve();
  private pushChain: Promise<void> = Promise.resolve();
  private pullPromise: Promise<void> | null = null;

  private readonly handleOnline = (): void => {
    this.refresh();
  };

  private readonly handleFocus = (): void => {
    this.refresh();
  };

  private readonly handleVisibility = (): void => {
    if (document.visibilityState === 'visible') this.refresh();
  };

  constructor() {
    this.local =
      typeof indexedDB === 'undefined'
        ? createMemoryWatchlistStorage()
        : createIndexedDbWatchlistStorage(indexedDB, 'rekha-wishlist');
    this.repo = new WatchlistRepository(this.local, NAMESPACE);

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
      window.addEventListener('focus', this.handleFocus);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibility);
    }
  }

  async load(): Promise<WatchlistCatalog> {
    try {
      await this.pull();
    } catch (error) {
      noteSyncFailure(error);
    }
    return this.repo.load();
  }

  subscribe(listener: (catalog: WatchlistCatalog) => void): () => void {
    const off = this.repo.subscribe(listener);
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      off();
    };
  }

  async createList(
    name: string,
    entries?: readonly WatchlistEntry[],
    options?: WatchlistOperationOptions,
  ): Promise<Watchlist> {
    const list = await this.withLocal(() =>
      this.repo.createList(name, entries, options),
    );
    this.schedulePush();
    return list;
  }

  async renameList(
    id: string,
    name: string,
    options?: WatchlistOperationOptions,
  ): Promise<Watchlist> {
    const list = await this.withLocal(() =>
      this.repo.renameList(id, name, options),
    );
    this.schedulePush();
    return list;
  }

  async removeList(
    id: string,
    options?: WatchlistOperationOptions,
  ): Promise<void> {
    await this.withLocal(() => this.repo.removeList(id, options));
    this.schedulePush();
  }

  async setActiveList(
    id: string | null,
    options?: WatchlistOperationOptions,
  ): Promise<void> {
    await this.withLocal(() => this.repo.setActiveList(id, options));
    this.schedulePush();
  }

  async addEntry(
    id: string,
    entry: WatchlistEntry,
    options?: WatchlistOperationOptions & { index?: number },
  ): Promise<Watchlist> {
    const list = await this.withLocal(() =>
      this.repo.addEntry(id, entry, options),
    );
    this.schedulePush();
    return list;
  }

  async removeEntry(
    id: string,
    entry: WatchlistEntry,
    options?: WatchlistOperationOptions,
  ): Promise<Watchlist> {
    const list = await this.withLocal(() =>
      this.repo.removeEntry(id, entry, options),
    );
    this.schedulePush();
    return list;
  }

  async moveEntry(
    id: string,
    entry: WatchlistEntry,
    index: number,
    options?: WatchlistOperationOptions,
  ): Promise<Watchlist> {
    const list = await this.withLocal(() =>
      this.repo.moveEntry(id, entry, index, options),
    );
    this.schedulePush();
    return list;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    if (this.pushTimer !== undefined) window.clearTimeout(this.pushTimer);
    if (this.retryTimer !== undefined) window.clearTimeout(this.retryTimer);
    this.listeners.clear();

    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
      window.removeEventListener('focus', this.handleFocus);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibility);
    }

    await this.localChain.catch(() => undefined);
    await this.local.close?.();
  }

  private withLocal<T>(task: () => Promise<T>): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error('The wishlist store is closed'));
    }

    const run = this.localChain.then(task, task);
    this.localChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private refresh(): void {
    if (this.closed) return;

    void this.push();
    if (this.listeners.size > 0) void this.pull();
  }

  private async readLocal(): Promise<WatchlistCatalog | null> {
    try {
      const raw = await this.local.read(NAMESPACE);
      return raw ? parseWatchlistCatalog(raw) : null;
    } catch {
      return null;
    }
  }

  private async writeLocal(catalog: WatchlistCatalog): Promise<WatchlistCatalog> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const current = await this.readLocal();
      const expected = current?.revision ?? 0;
      const next: WatchlistCatalog = {
        version: 1,
        revision: expected + 1,
        lists: cloneCatalog(catalog).lists,
        activeListId: catalog.activeListId,
      };

      try {
        await this.local.write(NAMESPACE, next, expected);
        return next;
      } catch (error) {
        if (attempt === 1) throw error;
      }
    }

    return catalog;
  }

  private remember(version: number, text: string): void {
    // A pull started before a push can finish later; never move the baseline
    // back to an older server version.
    if (this.meta && version < this.meta.version) return;
    this.meta = { version, text };
    writeMeta(this.meta);
  }

  private emit(catalog: WatchlistCatalog): void {
    if (this.listeners.size === 0) return;
    const copy = cloneCatalog(catalog);
    for (const listener of this.listeners) listener(copy);
  }

  private pull(): Promise<void> {
    if (this.closed) return Promise.resolve();

    const now = Date.now();
    if (now - this.lastPull < PULL_THROTTLE_MS) return Promise.resolve();
    this.lastPull = now;

    if (this.pullPromise) return this.pullPromise;

    this.pullPromise = this.pullOnce()
      .catch((error: unknown) => {
        noteSyncFailure(error);
      })
      .finally(() => {
        this.pullPromise = null;
      });

    return this.pullPromise;
  }

  private async pullOnce(): Promise<void> {
    const remoteDoc = await getSyncDocument(SERVER_KEY);
    if (this.closed) return;

    const action = await this.withLocal(
      async (): Promise<{ value: string; baseVersion: number } | null> => {
        const doc = remoteDoc;
        if (!doc) {
          this.schedulePush();
          return null;
        }

        const remote = parseCatalog(doc.value);
        if (!remote) return null;

        const local = await this.readLocal();
        if (!local) {
          await this.adoptRemote(remote, doc.version);
          return null;
        }

        const localText = JSON.stringify(local);
        const meta = this.meta;

        if (meta && meta.version === doc.version && meta.text === localText) {
          noteSyncSuccess();
          return null;
        }

        const localChanged = meta
          ? localText !== meta.text
          : local.lists.length > 0;
        const remoteChanged = meta ? meta.version !== doc.version : true;

        if (!localChanged) {
          await this.adoptRemote(remote, doc.version);
          return null;
        }

        if (!remoteChanged) {
          return { value: localText, baseVersion: meta?.version ?? 0 };
        }

        const merged = mergeCatalogs(local, remote);
        const normalized = await this.writeLocal(merged);
        this.emit(normalized);
        return { value: JSON.stringify(normalized), baseVersion: doc.version };
      },
    );

    if (action) {
      await this.pushValue(action.value, action.baseVersion);
    }
  }

  private async adoptRemote(
    remote: WatchlistCatalog,
    version: number,
  ): Promise<void> {
    const normalized = await this.writeLocal(remote);
    this.remember(version, JSON.stringify(normalized));
    this.emit(normalized);
    noteSyncSuccess();
  }

  private schedulePush(): void {
    if (this.closed) return;
    if (this.pushTimer !== undefined) window.clearTimeout(this.pushTimer);
    this.pushTimer = window.setTimeout(() => {
      this.pushTimer = undefined;
      void this.push();
    }, PUSH_DELAY_MS);
  }

  private scheduleRetry(): void {
    if (this.closed || this.retryTimer !== undefined) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = undefined;
      void this.push();
    }, RETRY_DELAY_MS);
  }

  private push(): Promise<void> {
    if (this.closed) return Promise.resolve();

    const run = this.pushChain.then(
      () => this.pushOnce(),
      () => this.pushOnce(),
    );
    this.pushChain = run.then(
      () => undefined,
      () => undefined,
    );

    return run.catch((error: unknown) => {
      noteSyncFailure(error);
      this.scheduleRetry();
    });
  }

  private async pushOnce(): Promise<void> {
    const catalog = await this.repo.load();
    const value = JSON.stringify(catalog);
    const meta = this.meta;

    if (meta?.text === value) return;

    await this.pushValue(value, meta?.version ?? 0);
  }

  private async pushValue(value: string, baseVersion: number): Promise<void> {
    try {
      const doc = await putSyncDocument(SERVER_KEY, { value, baseVersion });
      this.remember(doc.version, value);
      noteSyncSuccess();
      return;
    } catch (error) {
      if (error instanceof SyncConflictError && !error.doc) {
        // The server holds no document but this device expected one (a reset
        // or a first push that raced a delete). Retry as a create.
        if (baseVersion !== 0) {
          await this.pushValue(value, 0);
        } else {
          noteSyncFailure(error);
          this.scheduleRetry();
        }
        return;
      }

      if (!(error instanceof SyncConflictError) || !error.doc) {
        noteSyncFailure(error);
        this.scheduleRetry();
        return;
      }

      const conflict = error.doc;

      try {
        const mergedText = await this.withLocal(async () => {
          const current = (await this.readLocal()) ?? parseCatalog(value);
          const remote = parseCatalog(conflict.value);
          if (!current || !remote) return null;

          const merged = mergeCatalogs(current, remote);
          const normalized = await this.writeLocal(merged);
          this.emit(normalized);
          return JSON.stringify(normalized);
        });

        if (mergedText) {
          const doc = await putSyncDocument(SERVER_KEY, {
            value: mergedText,
            baseVersion: conflict.version,
          });
          this.remember(doc.version, mergedText);
          noteSyncSuccess();
          return;
        }
      } catch (mergeError) {
        noteSyncFailure(mergeError);
      }

      this.scheduleRetry();
    }
  }
}
