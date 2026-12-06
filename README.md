# Rekha

A focused NSE charting PWA built around the eight drawing tools that matter:
**Trendline, Horizontal Ray, Brush, Date Range, Price Range, Date & Price Range,
Arrow Mark Up and Arrow Mark Down.**

![Rekha desktop](artifacts/desktop.png)

## What works

- Installable PWA: manifest, service worker, offline app shell and an install prompt.
- The eight drawing tools, with selection, move, delete, magnet and undo/redo.
- Per-instrument drawings saved locally in IndexedDB; they survive reloads and offline use.
- A wishlist of stocks with live prices, one-tap charting and local persistence.
- NSE symbols and 5m / 15m / 1h / 1D / 1W intervals.
- Symbol search, chart types and the OpenAlgo Charts indicator library.
- Mobile layout with the packaged Draw sheet; desktop with a focused custom rail.
- Two data modes:
  - **demo** (default in development): deterministic synthetic NSE candles.
  - **upstox**: direct Upstox market data through a private Cloudflare Worker.

> Demo data is simulated. Upstox mode is for personal use only. Not investment advice.

## Quick start (demo)

```bash
npm install
npm run dev
# http://localhost:5173
```

Production build and PWA preview:

```bash
npm run build
npm run preview
# http://localhost:4173
```

Regenerate the PWA icons (Windows):

```bash
npm run icons
```

## Wishlist

![Rekha wishlist](artifacts/wishlist.png)

Open **Wishlist** in the chart's top bar, the star in the app header on a
phone, or under **More**. The panel starts empty:

- **Add NIFTY 50** (the chart symbol) adds whatever instrument is loaded.
- Type in **Add symbol** to search NSE, or press Enter to add the typed symbol.
- Click a row to chart it. The active row is marked.
- **New**, **Rename** and **Delete** manage named lists.

In Upstox mode prices come from `/api/quotes`, one LTP request for every row on
screen. Demo mode uses simulated quotes from the demo feed. A row without a
quote shows `n/a`, never a candle close.

Wishlists live in IndexedDB on this device, beside the chart layout, so they
survive reloads and offline use. They are not synced to a server.

## Live data: Upstox direct on Cloudflare

Rekha uses the Upstox **Analytics Token** and a Cloudflare Worker. The token never
reaches the browser.

### 1. Create the Upstox Analytics Token

1. Go to [Upstox Developer Apps](https://account.upstox.com/developer/apps).
2. Create an app if needed, then open the **Analytics** tab.
3. Generate the Analytics Token.

The token is free, read-only, valid for **1 year**, supports market data and
WebSocket, and does not require a static IP.

### 2. Add the token locally

```powershell
Copy-Item .dev.vars.example .dev.vars
```

Edit `.dev.vars`:

```dotenv
UPSTOX_ANALYTICS_TOKEN=your_token_here
```

Do not commit `.dev.vars`; it is gitignored.

### 3. Run the Worker and the PWA

Terminal 1:

```bash
npm run dev:worker
# wrangler dev on http://127.0.0.1:8787
```

Terminal 2:

```powershell
$env:VITE_DATA_SOURCE='upstox'
npm run dev
# http://localhost:5173, /api proxied to 8787
```

Or run both together:

```bash
npm run dev:all
```

`dev:all` uses the default development mode, which is **demo** unless you create
`.env.local`:

```dotenv
VITE_DATA_SOURCE=upstox
```

For a production-like test, build first and open the Worker directly:

```bash
npm run build
npx wrangler dev --port 8787 --local
# http://127.0.0.1:8787
```

### 4. Deploy to Cloudflare

Prerequisites:

- `nikchavan.dev` added to your Cloudflare account, with Cloudflare nameservers
  active.
- `npx wrangler login` completed in an interactive terminal.

Deploy:

```bash
npm run build
npx wrangler secret put UPSTOX_ANALYTICS_TOKEN
npm run deploy
```

`wrangler.jsonc` serves the PWA from `./dist`, routes `/api/*` to the Worker and
uses the SPA fallback for client-side routes. It also binds the custom domain:

```jsonc
"routes": [{ "pattern": "rekha.nikchavan.dev", "custom_domain": true }],
```

The domain must already be active in the same Cloudflare account. Deploying the
route creates the DNS record and certificate automatically. `workers.dev` is
disabled by default once a route is present, so the only public entry point is
`rekha.nikchavan.dev`.

### 5. Protect it with Cloudflare Access

Upstox’s API policy allows market data for **your own private use only**. Do not
make this deployment public.

In Cloudflare Zero Trust:

1. **Access → Applications → Add an application → Self-hosted**.
2. Application domain: `rekha.nikchavan.dev`.
3. Policy: **Allow** and add your email.
4. Save and test in a private browser window.

Test the installed PWA as well; Cloudflare Access login inside a standalone PWA
can be awkward on some phones.

## Architecture

```text
Rekha PWA (Cloudflare Workers Static Assets)
  │
  ├─ GET /api/bars     → Upstox historical + intraday candles
  ├─ GET /api/quote    → Upstox LTP V3
  ├─ GET /api/quotes   → Upstox LTP V3 for wishlist rows
  ├─ GET /api/search   → Upstox instrument search
  └─ GET /api/health   → Worker status

Cloudflare Worker
  └─ Upstox API (Analytics Token in a Worker secret)

PWA
  ├─ UpstoxFeed implements DataFeed:
  │    getBars, searchSymbols, subscribeBars (3-second quote polling)
  └─ UpstoxQuoteFeed implements QuoteFeed:
       getQuotes (/api/quotes, visible wishlist rows)
```

- **`worker/index.ts`** — Worker routes and static asset fallback.
- **`worker/upstox.ts`** — Upstox REST adapter:
  - historical V3 + intraday V3
  - LTP V3
  - instrument search and instrument-key resolution
- **`src/upstoxFeed.ts`** — browser-side `DataFeed`:
  - history from `/api/bars`
  - quotes from `/api/quote`
  - `CandleBuilder` from OpenAlgo Charts for live bars
- **`src/wishlist.ts`** — named wishlists persisted in IndexedDB through the
  OpenAlgo Charts watchlist store.
- **`src/quoteFeed.ts`** — batch quote source for wishlist rows, one
  `/api/quotes` request per poll.
- **`src/feed.ts`** — chooses demo or Upstox based on `VITE_DATA_SOURCE` and
  supplies the matching quote source.
- **`vite.config.ts`** — dev/preview proxy `/api` → `127.0.0.1:8787`;
  service worker uses `NetworkOnly` for `/api/`.
- **`wrangler.jsonc`** — Worker + static assets configuration.

## Upstox API notes

- Historical: `GET /v3/historical-candle/{instrument_key}/{unit}/{interval}/{to_date}/{from_date}`
- Intraday: `GET /v3/historical-candle/intraday/{instrument_key}/{unit}/{interval}`
- LTP: `GET /v3/market-quote/ltp?instrument_key=...`
- LTP batch: up to 500 comma-separated instrument keys per request.
- Instrument search: `GET /v2/instruments/search?query=...`
- Auth header: `Authorization: Bearer <analytics_token>`
- Rate limits: 50 requests/sec, 500/min and 2,000/30 min for market-data APIs.
- Instrument keys: `NSE_INDEX|Nifty 50`, `NSE_INDEX|Nifty Bank`,
  `NSE_EQ|INE002A01018` (Reliance).

Current-day intraday candles are merged with history. Daily and weekly forming
bars are built from quote polls.

## Tests

```bash
node scripts/test-tools.mjs   # all 8 tools, undo/redo, stale/load-error checks
node scripts/test-pwa.mjs     # manifest, service worker, persistence, offline reload
node scripts/test-mobile.mjs  # mobile Draw sheet, interval and symbol switching
node scripts/test-wishlist.mjs # add, quote, chart and persist wishlist rows
```

Upstox full-stack test with a mock Upstox API:

```bash
node scripts/mock-upstox.mjs
# .dev.vars should contain:
# UPSTOX_ANALYTICS_TOKEN=test
# UPSTOX_BASE_URL=http://127.0.0.1:5050
npx wrangler dev --port 8787 --local
node scripts/test-upstox.mjs
```

The test checks:
- LIVE badge
- 500 historical bars
- Quote poll updating the last bar
- No stale/load errors

Use `?poll=1` to force polling outside market hours in tests.

## Limitations

- Polling is every 3 seconds, not tick-by-tick. Add a Durable Object WebSocket
  relay later if needed. Wishlist quotes refresh every 5 seconds from a
  snapshot.
- Upstox Analytics Token expires after 1 year; generate a new one and update the
  Worker secret.
- Private use only. Do not share the deployment or use it for a public service
  without an authorised data licence.
- No order placement. This is a charting tool.
- No cloud sync for drawings or wishlists yet; they live in the browser’s IndexedDB.
- Daily/weekly forming bars are approximated from quotes; add intraday
  aggregation if you need exact daily OHLC while the market is open.

## Attribution

- Charting engine: [OpenAlgo Charts](https://github.com/marketcalls/openalgo-charts),
  Apache-2.0. Licence and NOTICE are in `licenses/`.
- Market data: [Upstox Developer API](https://upstox.com/developer/api-documentation/).
- Built with React, Vite and Cloudflare Workers.

Demo candles are synthetic. Nothing here is investment advice.
