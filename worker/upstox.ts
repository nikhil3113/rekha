import type { Env } from './types';

type Bar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  oi?: number;
};

type SearchRow = {
  instrument_key?: string;
  trading_symbol?: string;
  short_name?: string;
  name?: string;
  segment?: string;
  exchange?: string;
};

type IntervalSpec = {
  unit: 'minutes' | 'hours' | 'days' | 'weeks' | 'months';
  interval: string;
  seconds: number;
  lookbackDays: number;
};

const INTERVALS: Record<string, IntervalSpec> = {
  '1m': { unit: 'minutes', interval: '1', seconds: 60, lookbackDays: 5 },
  '5m': { unit: 'minutes', interval: '5', seconds: 300, lookbackDays: 10 },
  '15m': { unit: 'minutes', interval: '15', seconds: 900, lookbackDays: 30 },
  '1h': { unit: 'hours', interval: '1', seconds: 3600, lookbackDays: 90 },
  '1d': { unit: 'days', interval: '1', seconds: 86400, lookbackDays: 730 },
  '1w': { unit: 'weeks', interval: '1', seconds: 604800, lookbackDays: 3650 },
};

const STATIC_KEYS: Record<string, string> = {
  'NSE:NIFTY 50': 'NSE_INDEX|Nifty 50',
  'NSE:NIFTY50': 'NSE_INDEX|Nifty 50',
  'NSE:BANKNIFTY': 'NSE_INDEX|Nifty Bank',
  'NSE:NIFTY BANK': 'NSE_INDEX|Nifty Bank',
  'NSE:RELIANCE': 'NSE_EQ|INE002A01018',
  'NSE:HDFCBANK': 'NSE_EQ|INE040A01034',
  'NSE:TCS': 'NSE_EQ|INE467B01029',
  'NSE:INFY': 'NSE_EQ|INE009A01021',
  'NSE:SBIN': 'NSE_EQ|INE062A01020',
  'NSE:ITC': 'NSE_EQ|INE154A01025',
  'NSE:LT': 'NSE_EQ|INE018A01030',
  'NSE:BHARTIARTL': 'NSE_EQ|INE397D01024',
};

const instrumentCache = new Map<string, string>();

export class UpstoxError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'UpstoxError';
  }
}

function baseUrl(env: Env): string {
  return (env.UPSTOX_BASE_URL || 'https://api.upstox.com').replace(/\/+$/, '');
}

async function upstox(env: Env, path: string): Promise<Record<string, unknown>> {
  if (!env.UPSTOX_ANALYTICS_TOKEN) {
    throw new UpstoxError(500, 'UPSTOX_ANALYTICS_TOKEN is not configured');
  }

  const response = await fetch(`${baseUrl(env)}${path}`, {
    headers: {
      Authorization: `Bearer ${env.UPSTOX_ANALYTICS_TOKEN}`,
      Accept: 'application/json',
    },
  });

  const text = await response.text();
  if (!response.ok) {
    let message = text;
    try {
      const parsed = JSON.parse(text) as {
        message?: string;
        errors?: Array<{ message?: string }>;
      };
      message = parsed.errors?.[0]?.message ?? parsed.message ?? text;
    } catch {
      // Keep the raw body when Upstox does not return JSON.
    }
    throw new UpstoxError(
      response.status,
      `Upstox ${response.status}: ${message.slice(0, 300)}`,
    );
  }

  return JSON.parse(text) as Record<string, unknown>;
}

function intervalSpec(value: string | null): IntervalSpec {
  const raw = (value || '15m').toLowerCase();
  if (raw === 'd') return INTERVALS['1d'];
  if (raw === 'w') return INTERVALS['1w'];
  return INTERVALS[raw] ?? INTERVALS['15m'];
}

function numberParam(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function istDate(utcSeconds: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(utcSeconds * 1000));

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';

  return `${get('year')}-${get('month')}-${get('day')}`;
}

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function isWeekendDate(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

function latestWeekday(date: string): string {
  let current = date;
  while (isWeekendDate(current)) current = shiftDate(current, -1);
  return current;
}

function normalizeCandles(payload: Record<string, unknown>): Bar[] {
  const data = payload.data as { candles?: unknown } | undefined;
  const rows = Array.isArray(data?.candles) ? data.candles : [];
  const bars = new Map<number, Bar>();

  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) continue;

    const time = Math.floor(Date.parse(String(row[0])) / 1000);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);
    const oi = Number(row[6]);

    if (![time, open, high, low, close].every(Number.isFinite)) continue;

    bars.set(time, {
      time,
      open,
      high,
      low,
      close,
      ...(Number.isFinite(volume) ? { volume } : {}),
      ...(Number.isFinite(oi) ? { oi } : {}),
    });
  }

  return [...bars.values()].sort((a, b) => a.time - b.time);
}

function mergeBars(...groups: Bar[][]): Bar[] {
  const merged = new Map<number, Bar>();
  for (const group of groups) {
    for (const bar of group) merged.set(bar.time, bar);
  }
  return [...merged.values()].sort((a, b) => a.time - b.time);
}

type LtpQuote = {
  last: number;
  ltq?: number;
  volume?: number;
  previousClose?: number;
};

/**
 * Upstox keys the LTP payload by `NSE_EQ:INE...` while it returns
 * `instrument_token` with a pipe. Normalise both to one lookup key.
 */
function ltpRows(payload: Record<string, unknown>): Map<string, Record<string, unknown>> {
  const rows = new Map<string, Record<string, unknown>>();
  const data = payload.data;
  if (!data || typeof data !== 'object') return rows;

  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const row = value as Record<string, unknown>;
    rows.set(String(row.instrument_token ?? key).replaceAll(':', '|'), row);
  }

  return rows;
}

function parseLtp(row: Record<string, unknown> | undefined): LtpQuote | null {
  if (!row) return null;

  const last = Number(row.last_price ?? row.ltp);
  if (!Number.isFinite(last) || last <= 0) return null;

  const ltq = Number(row.ltq);
  const volume = Number(row.volume);
  const previousClose = Number(row.cp);

  return {
    last,
    ...(Number.isFinite(ltq) ? { ltq } : {}),
    ...(Number.isFinite(volume) ? { volume } : {}),
    ...(Number.isFinite(previousClose) && previousClose > 0 ? { previousClose } : {}),
  };
}

async function resolveInstrumentKey(
  env: Env,
  symbol: string,
  exchange: string,
): Promise<string> {
  const raw = symbol.trim();
  if (raw.includes('|')) return raw;

  const normalized = raw.toUpperCase();
  const staticKey = STATIC_KEYS[`${exchange}:${normalized}`];
  if (staticKey) return staticKey;

  const cacheKey = `${exchange}:${normalized}`;
  const cached = instrumentCache.get(cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({
    query: raw,
    exchanges: exchange || 'NSE',
    segments: 'EQ,INDEX',
    page_number: '1',
    records: '20',
  });

  const payload = await upstox(env, `/v2/instruments/search?${params.toString()}`);
  const rows = Array.isArray(payload.data) ? (payload.data as SearchRow[]) : [];

  const exact =
    rows.find(
      (row) =>
        String(row.trading_symbol ?? '').toUpperCase() === normalized &&
        String(row.exchange ?? '') === exchange,
    ) ??
    rows.find(
      (row) => String(row.trading_symbol ?? '').toUpperCase() === normalized,
    ) ??
    rows.find((row) =>
      String(row.segment ?? '').startsWith(`${exchange || 'NSE'}_`),
    ) ??
    rows[0];

  if (!exact?.instrument_key) {
    throw new UpstoxError(404, `No Upstox instrument found for ${raw}`);
  }

  instrumentCache.set(cacheKey, exact.instrument_key);
  return exact.instrument_key;
}

export async function handleBars(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const symbol = url.searchParams.get('symbol')?.trim() || 'NIFTY 50';
  const exchange = (url.searchParams.get('exchange')?.trim() || 'NSE').toUpperCase();
  const spec = intervalSpec(url.searchParams.get('interval'));
  const to = numberParam(url.searchParams.get('to'), Math.floor(Date.now() / 1000));
  const from = numberParam(url.searchParams.get('from'), to - spec.lookbackDays * 86400);

  const instrumentKey = await resolveInstrumentKey(env, symbol, exchange);

  // Upstox's historical endpoint returns nothing when the requested end date
  // is a weekend. Move the end date back to the last weekday, and retry a few
  // days for exchange holidays.
  let historicalToDate = latestWeekday(istDate(to));
  let fromDate = istDate(from);
  if (fromDate > historicalToDate) fromDate = historicalToDate;

  let historical = normalizeCandles(
    await upstox(
      env,
      `/v3/historical-candle/${encodeURIComponent(instrumentKey)}/${spec.unit}/${spec.interval}/${historicalToDate}/${fromDate}`,
    ),
  );

  if (historical.length === 0) {
    for (let back = 1; back <= 7; back += 1) {
      const candidate = shiftDate(historicalToDate, -back);
      if (isWeekendDate(candidate)) continue;

      historical = normalizeCandles(
        await upstox(
          env,
          `/v3/historical-candle/${encodeURIComponent(instrumentKey)}/${spec.unit}/${spec.interval}/${candidate}/${fromDate}`,
        ),
      );
      if (historical.length > 0) {
        historicalToDate = candidate;
        break;
      }
    }
  }

  let intraday: Bar[] = [];
  if (spec.seconds < 86400) {
    try {
      intraday = normalizeCandles(
        await upstox(
          env,
          `/v3/historical-candle/intraday/${encodeURIComponent(instrumentKey)}/${spec.unit}/${spec.interval}`,
        ),
      );
    } catch (error) {
      // Outside a trading session the intraday endpoint may return 400/404.
      if (
        !(error instanceof UpstoxError) ||
        (error.status !== 400 && error.status !== 404)
      ) {
        throw error;
      }
    }
  }

  const bars = mergeBars(historical, intraday).filter(
    (bar) => bar.time >= from - spec.seconds && bar.time <= to + spec.seconds,
  );

  return jsonResponse({ bars }, 200, 'public, max-age=30');
}

export async function handleQuote(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const symbol = url.searchParams.get('symbol')?.trim() || 'NIFTY 50';
  const exchange = (url.searchParams.get('exchange')?.trim() || 'NSE').toUpperCase();
  const instrumentKey = await resolveInstrumentKey(env, symbol, exchange);

  const payload = await upstox(
    env,
    `/v3/market-quote/ltp?instrument_key=${encodeURIComponent(instrumentKey)}`,
  );

  const rows = ltpRows(payload);
  if (!rows.has(instrumentKey)) {
    throw new UpstoxError(502, `No quote returned for ${symbol}`);
  }

  const quote = parseLtp(rows.get(instrumentKey));
  if (!quote) {
    throw new UpstoxError(502, `Invalid quote returned for ${symbol}`);
  }

  return jsonResponse({
    symbol,
    exchange,
    lastPrice: quote.last,
    ...(quote.ltq !== undefined ? { ltq: quote.ltq } : {}),
    ...(quote.volume !== undefined ? { volume: quote.volume } : {}),
    ...(quote.previousClose !== undefined ? { previousClose: quote.previousClose } : {}),
    timestamp: Math.floor(Date.now() / 1000),
  });
}

/**
 * One Upstox LTP request for every visible wishlist row. The widget asks for
 * the rows on screen, and Upstox accepts up to 500 instrument keys per call.
 */
export async function handleQuotes(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const symbols = url.searchParams.getAll('symbol');
  const exchanges = url.searchParams.getAll('exchange');

  const requested = symbols
    .map((symbol, index) => ({
      symbol: symbol.trim(),
      exchange: (exchanges[index] ?? 'NSE').trim().toUpperCase() || 'NSE',
    }))
    .filter((item) => item.symbol.length > 0)
    .slice(0, 500);

  if (requested.length === 0) return jsonResponse({ quotes: [] });

  // A symbol that cannot be resolved is left out rather than failing the
  // whole list; the panel marks its row unavailable. Resolve in small
  // batches so a long first open stays inside the instrument-search limit.
  const resolved: Array<{ symbol: string; exchange: string; key: string | null }> = [];
  for (let index = 0; index < requested.length; index += 10) {
    const batch = requested.slice(index, index + 10);
    resolved.push(
      ...(await Promise.all(
        batch.map(async (item) => {
          try {
            return {
              ...item,
              key: await resolveInstrumentKey(env, item.symbol, item.exchange),
            };
          } catch {
            return { ...item, key: null };
          }
        }),
      )),
    );
  }

  const keys = [
    ...new Set(resolved.map((item) => item.key).filter((key): key is string => key !== null)),
  ];
  if (keys.length === 0) return jsonResponse({ quotes: [] });

  const payload = await upstox(
    env,
    `/v3/market-quote/ltp?instrument_key=${encodeURIComponent(keys.join(','))}`,
  );
  const rows = ltpRows(payload);
  const time = Math.floor(Date.now() / 1_000);

  const quotes = resolved.flatMap((item) => {
    if (item.key === null) return [];

    const quote = parseLtp(rows.get(item.key));
    if (!quote) return [];

    return [
      {
        symbol: item.symbol,
        exchange: item.exchange,
        last: quote.last,
        ...(quote.previousClose !== undefined
          ? { previousClose: quote.previousClose }
          : {}),
        ...(quote.volume !== undefined ? { volume: quote.volume } : {}),
        time,
      },
    ];
  });

  return jsonResponse({ quotes }, 200);
}

export async function handleSearch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const query = url.searchParams.get('q')?.trim();
  if (!query) return jsonResponse({ results: [] });

  const params = new URLSearchParams({
    query,
    exchanges: 'NSE',
    segments: 'EQ,INDEX',
    page_number: '1',
    records: '20',
  });

  const payload = await upstox(env, `/v2/instruments/search?${params.toString()}`);
  const rows = Array.isArray(payload.data) ? (payload.data as SearchRow[]) : [];

  const results = rows
    .map((row) => ({
      symbol: String(row.trading_symbol ?? row.short_name ?? ''),
      exchange: String(row.exchange ?? 'NSE'),
      name: String(row.name ?? row.short_name ?? ''),
      assetClass: String(row.segment ?? '').includes('INDEX') ? 'Index' : 'Stock',
      instrumentKey: String(row.instrument_key ?? ''),
    }))
    .filter((row) => row.symbol);

  return jsonResponse({ results }, 200, 'public, max-age=3600');
}

export function jsonResponse(
  body: unknown,
  status = 200,
  cacheControl = 'no-store',
  extraHeaders?: HeadersInit,
): Response {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', cacheControl);

  return new Response(JSON.stringify(body), {
    status,
    headers,
  });
}
