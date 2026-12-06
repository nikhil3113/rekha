import {
  InstrumentDrawings,
  instrumentDrawingsKey,
  type DrawingInstrument,
  type DrawingsDocument,
} from 'openalgo-charts/draw';
import type { Widget } from 'openalgo-charts/widget';
import {
  SyncConflictError,
  getSyncDocument,
  putSyncDocument,
  type SyncDocument,
} from './client';
import { noteSyncFailure, noteSyncSuccess, setSyncState } from './status';

/**
 * Drawings are owned by the chart widget and persisted in IndexedDB per
 * instrument. This keeps a small synchronization pass beside that store:
 * pull the instrument's document when the chart opens it, push after edits,
 * and merge when another device saved in the meantime.
 */

const META_KEY = 'rekha:sync:drawings:v1';
const EMPTY_DOCUMENT = JSON.stringify({ version: 3, drawings: [] });
const PUSH_DELAY_MS = 700;
const PULL_INTERVAL_MS = 120_000;

type MetaEntry = {
  version: number;
  text: string;
};

type Meta = Record<string, MetaEntry>;

function readMeta(): Meta {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const meta: Meta = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue;
      const entry = value as { version?: unknown; text?: unknown };
      if (
        typeof entry.version === 'number' &&
        Number.isSafeInteger(entry.version) &&
        typeof entry.text === 'string'
      ) {
        meta[key] = { version: entry.version, text: entry.text };
      }
    }
    return meta;
  } catch {
    return {};
  }
}

function writeMeta(meta: Meta): void {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // A full or blocked localStorage only loses the sync baseline, not the
    // drawings themselves.
  }
}

function parseDocument(text: string | null): DrawingsDocument | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as DrawingsDocument;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function drawingCount(document: DrawingsDocument | null): number {
  return Array.isArray(document?.drawings) ? document.drawings.length : 0;
}

function mergeText(
  base: string | null,
  ours: string,
  theirs: string,
): string | null {
  try {
    const merged = InstrumentDrawings.merge(
      base ? JSON.parse(base) : null,
      JSON.parse(ours),
      JSON.parse(theirs),
    );
    return JSON.stringify(merged);
  } catch {
    return null;
  }
}

function serverKey(instrument: DrawingInstrument): string | null {
  const key = instrumentDrawingsKey(instrument);
  return key ? `drawings:${key}` : null;
}

function sameInstrument(
  left: DrawingInstrument | null,
  right: DrawingInstrument | null,
): boolean {
  return Boolean(
    left &&
      right &&
      left.symbol === right.symbol &&
      (left.exchange ?? '') === (right.exchange ?? ''),
  );
}

export class DrawingsSync {
  private readonly widget: Widget;
  private meta = readMeta();
  private current: DrawingInstrument | null = null;
  private chain: Promise<void> = Promise.resolve();
  private pushTimer: number | undefined;
  private pullTimer: number | undefined;
  private lastLocalChange = 0;
  private applying = false;
  private stopped = false;
  private readonly cleanup: Array<() => void> = [];

  constructor(widget: Widget) {
    this.widget = widget;
  }

  async start(): Promise<void> {
    if (this.stopped) return;

    this.current = this.instrument();

    this.cleanup.push(
      this.widget.on('symbol', this.handleSymbol),
      this.widget.chart.on('drawing:change', this.handleDrawingChange),
    );

    window.addEventListener('online', this.handleWake);
    window.addEventListener('focus', this.handleWake);
    document.addEventListener('visibilitychange', this.handleVisibility);

    this.pullTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') this.refresh();
    }, PULL_INTERVAL_MS);

    setSyncState('syncing', 'Syncing drawings…');
    await this.run(() => this.pullOnce());
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;

    if (this.pushTimer !== undefined) window.clearTimeout(this.pushTimer);
    if (this.pullTimer !== undefined) window.clearInterval(this.pullTimer);

    for (const off of this.cleanup) off();
    this.cleanup.length = 0;

    window.removeEventListener('online', this.handleWake);
    window.removeEventListener('focus', this.handleWake);
    document.removeEventListener('visibilitychange', this.handleVisibility);
  }

  private instrument(): DrawingInstrument | null {
    const symbol = this.widget.symbol();
    if (!symbol) return null;
    return { symbol, exchange: this.widget.exchange() };
  }

  private run(task: () => Promise<void>): Promise<void> {
    this.chain = this.chain.then(task).catch((error: unknown) => {
      if (!this.stopped) noteSyncFailure(error);
    });
    return this.chain;
  }

  private handleDrawingChange = (): void => {
    if (this.applying || this.stopped) return;
    this.lastLocalChange = Date.now();
    this.schedulePush();
  };

  private handleSymbol = (): void => {
    if (this.stopped) return;
    const previous = this.current;
    this.current = this.instrument();

    if (previous) {
      void this.run(() => this.pushOnce(previous));
    }
    void this.run(() => this.pullOnce());
  };

  private handleVisibility = (): void => {
    if (document.visibilityState === 'visible') this.refresh();
  };

  private handleWake = (): void => {
    this.refresh();
  };

  private refresh(): void {
    if (this.stopped) return;
    if (Date.now() - this.lastLocalChange < 3_000) return;
    void this.run(async () => {
      await this.flushPending();
      await this.pullOnce();
    });
  }

  private schedulePush(): void {
    if (this.pushTimer !== undefined) window.clearTimeout(this.pushTimer);
    this.pushTimer = window.setTimeout(() => {
      this.pushTimer = undefined;
      const instrument = this.current;
      if (instrument) void this.run(() => this.pushOnce(instrument));
    }, PUSH_DELAY_MS);
  }

  private async flushPending(): Promise<void> {
    const instrument = this.current;
    if (!instrument) return;
    await this.pushOnce(instrument);
  }

  private localDocument(
    instrument: DrawingInstrument,
  ): DrawingsDocument | null {
    return this.widget.instrumentDrawings?.document(instrument) ?? null;
  }

  private applyDocument(
    instrument: DrawingInstrument,
    text: string,
  ): boolean {
    if (!sameInstrument(instrument, this.instrument())) return false;

    const parsed = parseDocument(text);
    if (!parsed) return false;

    const store = this.widget.instrumentDrawings;
    if (!store) return false;

    this.applying = true;
    try {
      store.setDocument(instrument, parsed);
    } finally {
      // The widget announces the replacement; let that event settle before a
      // new local edit is treated as a change to push.
      window.setTimeout(() => {
        this.applying = false;
      }, 50);
    }
    return true;
  }

  private async pullOnce(): Promise<void> {
    if (this.stopped) return;
    const instrument = this.instrument();
    if (!instrument) return;
    this.current = instrument;

    const key = serverKey(instrument);
    if (!key) return;

    let remote: SyncDocument | null;
    try {
      remote = await getSyncDocument(key);
    } catch (error) {
      if (!this.stopped) noteSyncFailure(error);
      return;
    }

    if (this.stopped) return;

    const local = this.localDocument(instrument);
    const localText = local ? JSON.stringify(local) : EMPTY_DOCUMENT;
    const meta = this.meta[key];

    if (!remote) {
      if (drawingCount(local) > 0) {
        // 0 means "the server should have no document". If another device
        // created one between this read and the write, the conflict path
        // merges instead of overwriting it.
        await this.pushValue(key, localText, 0, instrument);
      } else {
        noteSyncSuccess();
      }
      return;
    }

    if (remote.value === localText) {
      this.remember(key, remote.version, localText);
      noteSyncSuccess();
      return;
    }

    const localChanged = meta ? localText !== meta.text : drawingCount(local) > 0;
    const remoteChanged = meta ? remote.version !== meta.version : true;

    if (!localChanged) {
      if (remoteChanged) this.applyDocument(instrument, remote.value);
      this.remember(key, remote.version, remote.value);
      noteSyncSuccess();
      return;
    }

    if (!remoteChanged) {
      await this.pushValue(key, localText, meta.version, instrument);
      return;
    }

    const merged = mergeText(
      meta?.text ?? null,
      localText,
      remote.value,
    );

    if (!merged) {
      // A merge should not fail for documents this library wrote. If it does,
      // keep the local drawing rather than silently discarding the edit.
      await this.pushValue(key, localText, null, instrument, true);
      return;
    }

    this.applyDocument(instrument, merged);
    await this.pushValue(key, merged, remote.version, instrument);
  }

  private async pushOnce(instrument: DrawingInstrument): Promise<void> {
    if (this.stopped) return;
    const key = serverKey(instrument);
    if (!key) return;

    const local = this.localDocument(instrument);
    if (!local) return;

    const localText = JSON.stringify(local);
    const meta = this.meta[key];

    if (meta?.text === localText) return;

    await this.pushValue(key, localText, meta?.version ?? 0, instrument);
  }

  private async pushValue(
    key: string,
    value: string,
    baseVersion: number | null,
    instrument: DrawingInstrument,
    force = false,
  ): Promise<void> {
    try {
      const saved = await putSyncDocument(key, {
        value,
        baseVersion: force ? null : baseVersion,
        force,
      });
      this.remember(key, saved.version, value);
      noteSyncSuccess();
    } catch (error) {
      if (error instanceof SyncConflictError && !error.doc) {
        // The store was reset while this device held an old baseline. Create
        // the document again instead of retrying the same stale version.
        if (baseVersion !== 0) {
          await this.pushValue(key, value, 0, instrument);
        } else {
          await this.pushValue(key, value, null, instrument, true);
        }
        return;
      }

      if (!(error instanceof SyncConflictError) || !error.doc) {
        if (!this.stopped) noteSyncFailure(error);
        return;
      }

      const meta = this.meta[key];
      const merged = mergeText(meta?.text ?? null, value, error.doc.value);
      if (!merged) {
        await this.pushValue(key, value, null, instrument, true);
        return;
      }

      this.applyDocument(instrument, merged);
      const saved = await putSyncDocument(key, {
        value: merged,
        baseVersion: error.doc.version,
      });
      this.remember(key, saved.version, merged);
      noteSyncSuccess();
    }
  }

  private remember(key: string, version: number, text: string): void {
    this.meta[key] = { version, text };
    writeMeta(this.meta);
  }
}
