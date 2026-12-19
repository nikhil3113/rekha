import { tryResolveInterval } from 'openalgo-charts';
import {
  createIndexedDbWidgetStorage,
  customTimeframeCode,
  defaultStorage,
  STATE_KEY,
  WidgetStorage,
} from 'openalgo-charts/widget';

/** Intervals the app offers in the top bar. */
export const CHART_INTERVALS = ['5m', '15m', '1h', '1d', '1w'] as const;

export type ChartInterval = (typeof CHART_INTERVALS)[number];

/** Interval a browser with nothing saved opens on. */
export const DEFAULT_CHART_INTERVAL: ChartInterval = '15m';

/**
 * The widget's persistence namespace. Keep this stable: the saved interval
 * lives beside the chart state and drawings under this name.
 */
export const CHART_PERSIST_NAMESPACE = 'rekha';

// The widget's default database name. Reading through its own storage helper
// keeps migrations, journals and the localStorage fallback identical to the
// widget's restore path.
const WIDGET_DATABASE = 'openalgo-charts-widget';

function acceptedInterval(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim();
  if (code === '') return null;

  const resolved = tryResolveInterval(code);
  if (resolved) {
    return resolved.bucketing.mode === 'interval' && resolved.bucketing.seconds <= 0
      ? null
      : code;
  }

  // Calendar intervals (months, quarters, years) are registered the first
  // time their code is used, so validate them the way the timeframe dialog
  // does and hand back the canonical token.
  const calendar = /^(\d*)([MQY])$/.exec(code);
  if (!calendar) return null;
  const count = calendar[1] === '' ? 1 : Number(calendar[1]);
  const unit =
    calendar[2] === 'M' ? 'months' : calendar[2] === 'Q' ? 'quarters' : 'years';
  if (!Number.isInteger(count) || count < 1 || count > 100_000) return null;
  try {
    return customTimeframeCode(count, unit);
  } catch {
    return null;
  }
}

function stateInterval(state: unknown): string | null {
  if (!state || typeof state !== 'object') return null;
  const record = state as { version?: unknown; interval?: unknown };
  if (record.version !== 1) return null;
  return acceptedInterval(record.interval);
}

function indexedDbFactory(): IDBFactory | null {
  try {
    return typeof indexedDB === 'undefined' ? null : indexedDB;
  } catch {
    return null;
  }
}

type IndexedDbRead =
  | { available: true; interval: string | null }
  | { available: false };

async function readIndexedDbInterval(factory: IDBFactory): Promise<IndexedDbRead> {
  let failed = false;
  const store = createIndexedDbWidgetStorage(factory, WIDGET_DATABASE);
  const storage = new WidgetStorage(CHART_PERSIST_NAMESPACE, store, {
    onError: (error) => {
      if (error.operation === 'load') failed = true;
    },
  });

  try {
    await storage.load();
    if (failed) return { available: false };
    return { available: true, interval: stateInterval(storage.get(STATE_KEY)) };
  } catch {
    return { available: false };
  } finally {
    storage.close();
    store.close();
  }
}

function readLocalStorageInterval(): string | null {
  try {
    const storage = defaultStorage();
    if (!storage) return null;
    const widgetStorage = new WidgetStorage(CHART_PERSIST_NAMESPACE, storage);
    try {
      return stateInterval(widgetStorage.get(STATE_KEY));
    } finally {
      widgetStorage.close();
    }
  } catch {
    return null;
  }
}

/**
 * The interval the widget last saved, when the chart library can resolve it.
 * Null on a fresh browser or when storage cannot be read, so the caller can
 * apply its own default.
 */
export async function readSavedChartInterval(): Promise<string | null> {
  const factory = indexedDbFactory();
  if (factory) {
    const indexedDb = await readIndexedDbInterval(factory);
    if (indexedDb.available) return indexedDb.interval;
  }
  return readLocalStorageInterval();
}
