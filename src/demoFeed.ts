import type {
  Bar,
  BarsPage,
  BarsPageRequest,
  BarsRequest,
  DataFeed,
  QuoteFeed,
  QuoteRequest,
  QuoteSnapshot,
  SymbolMatch,
  SymbolSearchRequest,
} from 'openalgo-charts';

/**
 * A deterministic, offline-friendly NSE demo feed.
 *
 * The app is deliberately data-agnostic: this class implements the same
 * DataFeed contract a real broker adapter will implement later. Everything is
 * generated locally, so the PWA works without a network connection.
 */

type SymbolDef = {
  symbol: string;
  name: string;
  exchange: string;
  assetClass: string;
  base: number;
  dailyVol: number;
  drift: number;
  dailyVolume?: number;
};

const SYMBOLS: SymbolDef[] = [
  { symbol: 'NIFTY 50', name: 'Nifty 50 Index', exchange: 'NSE', assetClass: 'Index', base: 24350, dailyVol: 0.008, drift: 0.00018 },
  { symbol: 'BANKNIFTY', name: 'Nifty Bank Index', exchange: 'NSE', assetClass: 'Index', base: 52100, dailyVol: 0.011, drift: 0.0002 },
  { symbol: 'FINNIFTY', name: 'Nifty Financial Services Index', exchange: 'NSE', assetClass: 'Index', base: 23400, dailyVol: 0.009, drift: 0.00016 },
  { symbol: 'RELIANCE', name: 'Reliance Industries', exchange: 'NSE', assetClass: 'Stock', base: 1452, dailyVol: 0.012, drift: 0.00022, dailyVolume: 8_500_000 },
  { symbol: 'HDFCBANK', name: 'HDFC Bank', exchange: 'NSE', assetClass: 'Stock', base: 1710, dailyVol: 0.011, drift: 0.0002, dailyVolume: 12_000_000 },
  { symbol: 'TCS', name: 'Tata Consultancy Services', exchange: 'NSE', assetClass: 'Stock', base: 4210, dailyVol: 0.01, drift: 0.00012, dailyVolume: 2_800_000 },
  { symbol: 'INFY', name: 'Infosys', exchange: 'NSE', assetClass: 'Stock', base: 1860, dailyVol: 0.011, drift: 0.00015, dailyVolume: 6_500_000 },
  { symbol: 'SBIN', name: 'State Bank of India', exchange: 'NSE', assetClass: 'Stock', base: 842, dailyVol: 0.013, drift: 0.00025, dailyVolume: 14_000_000 },
  { symbol: 'ITC', name: 'ITC', exchange: 'NSE', assetClass: 'Stock', base: 468, dailyVol: 0.009, drift: 0.0001, dailyVolume: 11_000_000 },
  { symbol: 'LT', name: 'Larsen & Toubro', exchange: 'NSE', assetClass: 'Stock', base: 3680, dailyVol: 0.011, drift: 0.00018, dailyVolume: 2_200_000 },
  { symbol: 'BHARTIARTL', name: 'Bharti Airtel', exchange: 'NSE', assetClass: 'Stock', base: 1640, dailyVol: 0.011, drift: 0.00021, dailyVolume: 7_000_000 },
];

const DAY_SECONDS = 86_400;
const IST_OFFSET_SECONDS = 5.5 * 60 * 60;
const SESSION_START_MINUTES = 9 * 60 + 15;
const SESSION_END_MINUTES = 15 * 60 + 30;
const INTRADAY_BARS = 1_600;
const DAILY_BARS = 900;
const WEEKLY_BARS = 300;

function hashString(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function gaussian(random: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = random();
  while (v === 0) v = random();
  const value = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return Math.max(-3, Math.min(3, value));
}

export function intervalToSeconds(interval: string): number {
  const token = interval.trim().toLowerCase();
  if (token === 'd' || token === '1d' || token === 'day') return DAY_SECONDS;
  if (token === 'w' || token === '1w' || token === 'week') return 7 * DAY_SECONDS;
  const match = /^(\d+)\s*(m|h|d|w)$/.exec(token);
  if (!match) return DAY_SECONDS;
  const amount = Number(match[1]);
  switch (match[2]) {
    case 'm':
      return Math.max(60, amount * 60);
    case 'h':
      return amount * 3_600;
    case 'd':
      return amount * DAY_SECONDS;
    case 'w':
      return amount * 7 * DAY_SECONDS;
    default:
      return DAY_SECONDS;
  }
}

function findSymbol(symbol: string, exchange?: string): SymbolDef {
  const key = symbol.trim().toUpperCase();
  const known = SYMBOLS.find(
    (item) => item.symbol.toUpperCase() === key && (!exchange || item.exchange === exchange),
  );
  if (known) return known;
  return {
    symbol,
    name: symbol,
    exchange: exchange || 'NSE',
    assetClass: 'Stock',
    base: 1_000,
    dailyVol: 0.012,
    drift: 0.00015,
    dailyVolume: 1_000_000,
  };
}

type IstParts = {
  year: number;
  month: number;
  day: number;
  minutes: number;
  weekday: number;
};

function getIstParts(nowMs: number): IstParts {
  const ist = new Date(nowMs + IST_OFFSET_SECONDS * 1_000);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth(),
    day: ist.getUTCDate(),
    minutes: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
    weekday: ist.getUTCDay(),
  };
}

function isWeekend(date: Date): boolean {
  return date.getUTCDay() === 0 || date.getUTCDay() === 6;
}

function latestSessionDate(nowMs: number): Date {
  const ist = getIstParts(nowMs);
  const cursor = new Date(Date.UTC(ist.year, ist.month, ist.day));
  const isTradingDay = ist.weekday !== 0 && ist.weekday !== 6;
  const hasOpened = ist.minutes >= SESSION_START_MINUTES;
  if (!isTradingDay || !hasOpened) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  while (isWeekend(cursor)) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return cursor;
}

function recentTradingDays(end: Date, count: number): Date[] {
  const days: Date[] = [];
  const cursor = new Date(end.getTime());
  while (days.length < count) {
    if (!isWeekend(cursor)) {
      days.push(new Date(cursor.getTime()));
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return days.reverse();
}

/** UTC seconds for an IST wall-clock time on a given date. */
function istWallClockToUtcSeconds(date: Date, minutes: number): number {
  return Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 1_000 +
      minutes * 60 -
      IST_OFFSET_SECONDS,
  );
}

function intradayTimes(intervalSeconds: number, count: number, nowMs: number): number[] {
  const sessionMinutes = SESSION_END_MINUTES - SESSION_START_MINUTES;
  const barsPerDay = Math.max(1, Math.floor((sessionMinutes * 60) / intervalSeconds));
  const daysNeeded = Math.ceil(count / barsPerDay) + 2;
  const days = recentTradingDays(latestSessionDate(nowMs), daysNeeded);
  const nowSeconds = Math.floor(nowMs / 1_000);
  const times: number[] = [];
  const stepMinutes = intervalSeconds / 60;

  for (const day of days) {
    for (
      let minutes = SESSION_START_MINUTES;
      minutes + stepMinutes <= SESSION_END_MINUTES;
      minutes += stepMinutes
    ) {
      const time = istWallClockToUtcSeconds(day, minutes);
      if (time <= nowSeconds) {
        times.push(time);
      }
    }
  }

  return times.slice(-count);
}

function dailyTimes(count: number, nowMs: number): number[] {
  return recentTradingDays(latestSessionDate(nowMs), count).map((day) =>
    Math.floor(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) / 1_000),
  );
}

function weeklyTimes(count: number, nowMs: number): number[] {
  const latest = latestSessionDate(nowMs);
  const cursor = new Date(Date.UTC(latest.getUTCFullYear(), latest.getUTCMonth(), latest.getUTCDate()));
  const weekday = cursor.getUTCDay();
  cursor.setUTCDate(cursor.getUTCDate() - (weekday - 1));
  const times: number[] = [];
  while (times.length < count) {
    times.push(Math.floor(cursor.getTime() / 1_000));
    cursor.setUTCDate(cursor.getUTCDate() - 7);
  }
  return times.reverse();
}

function roundPrice(value: number): number {
  return Math.round(value * 100) / 100;
}

function generateBars(def: SymbolDef, intervalSeconds: number, nowMs: number): Bar[] {
  const isIntraday = intervalSeconds < DAY_SECONDS;
  const times =
    intervalSeconds >= 7 * DAY_SECONDS
      ? weeklyTimes(WEEKLY_BARS, nowMs)
      : isIntraday
        ? intradayTimes(intervalSeconds, INTRADAY_BARS, nowMs)
        : dailyTimes(DAILY_BARS, nowMs);

  const random = mulberry32(hashString(`${def.symbol}|${def.exchange}|${intervalSeconds}`));
  const volatility = def.dailyVol * Math.sqrt(intervalSeconds / DAY_SECONDS);
  const drift = def.drift * (intervalSeconds / DAY_SECONDS);

  let previousClose = def.base;
  const bars: Bar[] = times.map((time) => {
    const gap = gaussian(random) * volatility * 0.15;
    const open = Math.max(0.01, previousClose * (1 + gap));
    const close = Math.max(0.01, open * (1 + drift + gaussian(random) * volatility));
    const wickUp = Math.abs(gaussian(random)) * volatility * 0.45;
    const wickDown = Math.abs(gaussian(random)) * volatility * 0.45;
    const high = Math.max(open, close) * (1 + wickUp);
    const low = Math.max(0.01, Math.min(open, close) * (1 - wickDown));
    const volume =
      def.dailyVolume === undefined
        ? undefined
        : Math.max(
            1,
            Math.round(
              def.dailyVolume * (intervalSeconds / DAY_SECONDS) * (0.55 + random()),
            ),
          );

    const bar: Bar = {
      time,
      open,
      high,
      low,
      close,
      ...(volume === undefined ? {} : { volume }),
    };
    previousClose = close;
    return bar;
  });

  const last = bars[bars.length - 1];
  if (!last) return bars;

  // Keep every interval on the same "current" price for the same symbol, so
  // switching timeframes does not make the instrument jump.
  const factor = def.base / last.close;
  for (const bar of bars) {
    bar.open = roundPrice(bar.open * factor);
    bar.high = roundPrice(bar.high * factor);
    bar.low = roundPrice(bar.low * factor);
    bar.close = roundPrice(bar.close * factor);
    bar.high = Math.max(bar.high, bar.open, bar.close);
    bar.low = Math.min(bar.low, bar.open, bar.close);
  }

  return bars;
}

export class DemoFeed implements DataFeed, QuoteFeed {
  private readonly cache = new Map<string, Bar[]>();

  private keyFor(request: Pick<BarsRequest, 'symbol' | 'exchange' | 'interval'>): string {
    return `${request.symbol.trim().toUpperCase()}|${request.exchange || 'NSE'}|${intervalToSeconds(request.interval)}`;
  }

  private barsFor(request: Pick<BarsRequest, 'symbol' | 'exchange' | 'interval'>): Bar[] {
    const key = this.keyFor(request);
    const cached = this.cache.get(key);
    if (cached) return cached;

    const def = findSymbol(request.symbol, request.exchange);
    const bars = generateBars(def, intervalToSeconds(request.interval), Date.now());
    this.cache.set(key, bars);
    return bars;
  }

  async getBars(request: BarsRequest): Promise<Bar[]> {
    let bars = this.barsFor(request);

    if (request.from !== undefined) {
      bars = bars.filter((bar) => bar.time >= request.from!);
    }
    if (request.to !== undefined) {
      bars = bars.filter((bar) => bar.time <= request.to!);
    }
    if (request.countBack !== undefined && bars.length > request.countBack) {
      bars = bars.slice(-request.countBack);
    }

    return bars.map((bar) => ({ ...bar }));
  }

  async getBarsPage(request: BarsPageRequest): Promise<BarsPage> {
    const all = this.barsFor(request).filter((bar) => bar.time < request.before);
    const bars = all.slice(-request.countBack);
    return {
      bars: bars.map((bar) => ({ ...bar })),
      hasMore: all.length > bars.length,
      nextBefore: bars[0]?.time,
    };
  }

  /**
   * Simulated wishlist quotes. The last price drifts inside a one-minute
   * bucket so the list feels alive, while the previous close comes from the
   * daily series so the change figure stays consistent with the chart.
   */
  async getQuotes(request: QuoteRequest): Promise<QuoteSnapshot[]> {
    const now = Date.now();
    const nowSeconds = Math.floor(now / 1_000);
    const bucket = Math.floor(now / 60_000);

    return request.instruments.map(({ symbol, exchange }) => {
      const def = findSymbol(symbol, exchange);
      const daily = this.barsFor({ symbol, exchange: def.exchange, interval: '1d' });
      const previousClose = daily.at(-2)?.close ?? def.base;
      const random = mulberry32(
        hashString(`quote|${def.symbol}|${def.exchange}|${bucket}`),
      );
      const drift = (random() - 0.5) * def.dailyVol * 0.4;

      return {
        symbol,
        exchange: exchange || def.exchange,
        last: roundPrice(def.base * (1 + drift)),
        previousClose: roundPrice(previousClose),
        ...(def.dailyVolume === undefined
          ? {}
          : {
              volume: Math.max(
                1,
                Math.round(def.dailyVolume * (0.45 + random() * 0.35)),
              ),
            }),
        time: nowSeconds,
      };
    });
  }

  async searchSymbols(request: SymbolSearchRequest): Promise<SymbolMatch[]> {
    const query = request.query.trim().toLowerCase();
    const matches = SYMBOLS.filter((item) => {
      if (!query) return true;
      return (
        item.symbol.toLowerCase().includes(query) ||
        item.name.toLowerCase().includes(query)
      );
    }).slice(0, 10);

    return matches.map((item) => ({
      symbol: item.symbol,
      exchange: item.exchange,
      name: item.name,
      assetClass: item.assetClass,
    }));
  }
}

export const DEMO_SYMBOLS = SYMBOLS;
