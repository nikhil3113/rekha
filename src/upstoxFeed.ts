import {
  CandleBuilder,
  type Bar,
  type BarSubscriptionOptions,
  type BarsRequest,
  type DataFeed,
  type LiveBarMeta,
  type SymbolMatch,
  type SymbolSearchRequest,
  type UnsubscribeFn,
} from 'openalgo-charts';

type BarsResponse = {
  bars?: Bar[];
  message?: string;
};

type QuoteResponse = {
  lastPrice?: number;
  ltq?: number;
  timestamp?: number;
  message?: string;
};

type SearchResponse = {
  results?: SymbolMatch[];
  message?: string;
};

function intervalToSeconds(interval: string): number {
  const intervals: Record<string, number> = {
    '1m': 60,
    '5m': 300,
    '15m': 900,
    '1h': 3600,
    '1d': 86400,
    '1w': 604800,
  };
  return intervals[interval.toLowerCase()] ?? 900;
}

function isNseMarketOpen(now = new Date()): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';

  const weekday = get('weekday');
  if (weekday === 'Sat' || weekday === 'Sun') return false;

  const minutes = Number(get('hour')) * 60 + Number(get('minute'));
  return minutes >= 9 * 60 + 15 && minutes <= 15 * 60 + 30;
}

/**
 * Browser-side adapter for the Cloudflare Worker in worker/index.ts.
 * The Upstox Analytics Token stays in the Worker; this file never sees it.
 */
export class UpstoxFeed implements DataFeed {
  async getBars(request: BarsRequest): Promise<Bar[]> {
    const params = new URLSearchParams({
      symbol: request.symbol,
      exchange: request.exchange,
      interval: request.interval,
    });
    if (request.from !== undefined) params.set('from', String(request.from));
    if (request.to !== undefined) params.set('to', String(request.to));

    const response = await fetch(`/api/bars?${params.toString()}`, {
      signal: request.signal,
    });
    const payload = (await response.json()) as BarsResponse;

    if (!response.ok) {
      throw new Error(payload.message ?? `Bars request failed (${response.status})`);
    }

    return Array.isArray(payload.bars) ? payload.bars : [];
  }

  async searchSymbols(request: SymbolSearchRequest): Promise<SymbolMatch[]> {
    const params = new URLSearchParams({ q: request.query });
    const response = await fetch(`/api/search?${params.toString()}`, {
      signal: request.signal,
    });
    const payload = (await response.json()) as SearchResponse;

    if (!response.ok) {
      throw new Error(payload.message ?? `Symbol search failed (${response.status})`);
    }

    return Array.isArray(payload.results) ? payload.results : [];
  }

  subscribeBars(
    request: BarsRequest,
    onBar: (bar: Bar, meta?: LiveBarMeta) => void,
    options?: BarSubscriptionOptions,
  ): UnsubscribeFn {
    const builder = new CandleBuilder({
      intervalSec: intervalToSeconds(request.interval),
      volumeMode: 'ltq-sum',
    });

    if (options?.seedFrom) builder.seed(options.seedFrom);

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const forcePoll =
      import.meta.env.VITE_UPSTOX_FORCE_POLL === 'true' ||
      new URLSearchParams(window.location.search).has('poll');

    const poll = async () => {
      if (stopped) return;

      let delay = 3000;

      if (!document.hidden && (forcePoll || isNseMarketOpen())) {
        try {
          const params = new URLSearchParams({
            symbol: request.symbol,
            exchange: request.exchange,
          });
          const response = await fetch(`/api/quote?${params.toString()}`, {
            signal: request.signal,
          });
          const payload = (await response.json()) as QuoteResponse;

          if (!response.ok) {
            throw new Error(payload.message ?? `Quote request failed (${response.status})`);
          }

          if (typeof payload.lastPrice === 'number' && payload.lastPrice > 0) {
            const update = builder.onTick({
              time: payload.timestamp ?? Math.floor(Date.now() / 1000),
              price: payload.lastPrice,
              ltq: payload.ltq,
            });
            if (update) onBar(update.bar);
          }

          failures = 0;
        } catch (error) {
          if (stopped) return;
          failures += 1;
          delay = Math.min(30000, 3000 * 2 ** Math.min(failures, 4));
          console.warn('Upstox quote poll failed', error);
        }
      } else {
        delay = 30000;
      }

      if (!stopped) timer = setTimeout(poll, delay);
    };

    void poll();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }
}
