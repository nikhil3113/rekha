# Rekha

A focused NSE charting PWA built around the eight drawing tools that matter:
**Trendline, Horizontal Ray, Brush, Date Range, Price Range, Date & Price Range,
Arrow Mark Up and Arrow Mark Down.**

![Rekha desktop](artifacts/desktop.png)

## What works

- Installable PWA: manifest, service worker, offline app shell and an install prompt.
- The eight drawing tools, with selection, move, delete, magnet and undo/redo.
- Per-instrument drawings saved locally in IndexedDB; they survive reloads and
  offline use.
- A wishlist of stocks with live prices, one-tap charting and local persistence.
- Drawings and wishlists sync across devices through a Cloudflare Durable
  Object when the app is behind Cloudflare Access. Offline edits stay local and
  merge when the device reconnects.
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

Wishlists live in IndexedDB beside the chart layout, so they survive reloads
and offline use. When the sync Worker is available they also follow the person
across devices; see [Sync drawings and wishlist](#sync-drawings-and-wishlist).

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
SYNC_DEV_USER=local-dev
```

`SYNC_DEV_USER` is a local-only identity for the sync Worker. Wrangler serves
local requests under the deployed route, so this variable is what tells the
Worker the request is a development one. Never set it on the deployed Worker;
production identity comes from Cloudflare Access. Restart `npm run dev:worker`
after changing `.dev.vars`.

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
npx wrangler secret put ACCESS_TEAM_DOMAIN
npx wrangler secret put ACCESS_AUDIENCE
npm run deploy
```

`ACCESS_TEAM_DOMAIN` and `ACCESS_AUDIENCE` can also be set in the dashboard
under **Settings → Variables and Secrets** after the Access application exists.

`wrangler.jsonc` serves the PWA from `./dist`, routes `/api/*` to the Worker and
uses the SPA fallback for client-side routes. It also binds the custom domain:

```jsonc
"routes": [{ "pattern": "rekha.nikchavan.dev", "custom_domain": true }],
```

The domain must already be active in the same Cloudflare account. Deploying the
route creates the DNS record and certificate automatically. `workers.dev` is
disabled by default once a route is present, so the only public entry point is
`rekha.nikchavan.dev`.

`wrangler.jsonc` also declares the `SyncRoom` Durable Object migration, so the
same deploy creates the sync namespace. No separate D1 or KV resource is
needed. Sync remains off until the Access JWT values are configured.

### 5. Protect it with Cloudflare Access

Upstox’s API policy allows market data for **your own private use only**. Do not
make this deployment public.

In Cloudflare Zero Trust:

1. **Access → Applications → Add an application → Self-hosted**.
2. Application domain: `rekha.nikchavan.dev`.
3. Policy: **Allow** and add your email.
4. Save and test in a private browser window.
5. Copy the **Application Audience (AUD) Tag** from the application overview,
   then set `ACCESS_AUDIENCE` and `ACCESS_TEAM_DOMAIN` on the Worker. Restart or
   redeploy so the sync health check picks them up.

Test the installed PWA as well; Cloudflare Access login inside a standalone PWA
can be awkward on some phones.

## Sync drawings and wishlist

Drawings still save to IndexedDB first, so the chart works offline exactly as
before. A sync pass runs beside that store:

- when the app opens and whenever the chart changes instrument, it pulls that
  instrument's document; drawings already in IndexedDB are pushed the first
  time their instrument is opened after the update;
- after a drawing change it debounces, then pushes the document;
- when another device saved newer drawings, the two documents are merged by
  drawing id (including deletes) instead of overwriting one side;
- the wishlist pulls when its panel opens and pushes each change after a short
  debounce. Lists are merged by id and by entry when two devices diverge.

The server is one `SyncRoom` Durable Object per person, with SQLite storage.
`/api/sync/doc` uses compare-and-write versions, so a stale device receives a
conflict, merges, and retries. No D1 or KV resource needs to be created;
`npm run deploy` applies the Durable Object migration in `wrangler.jsonc`.

### Identity

Production identity comes from **Cloudflare Access**. The Worker verifies the
`Cf-Access-Jwt-Assertion` header itself: RS256 signature against the team’s
published Access keys, plus the application audience, issuer and token
lifetime. It does not trust the email or client-id headers on their own.

Set these on the deployed Worker under **Settings → Variables and Secrets**:

```dotenv
ACCESS_TEAM_DOMAIN=yourteam.cloudflareaccess.com
ACCESS_AUDIENCE=your_access_application_aud_tag
```

- The AUD tag is on the Access application’s **Overview** page.
- The team domain is the `*.cloudflareaccess.com` domain shown in Zero Trust
  settings, for example `yourteam.cloudflareaccess.com`.
- Without both values, sync stays off and the header shows **Local only**.
  The chart and wishlist keep working locally.

Both devices must sign in to Access as the same person. An invalid or missing
token returns `401`. Service-token logins are keyed by the JWT’s
`common_name`.

For local development, `SYNC_DEV_USER=local-dev` in `.dev.vars` supplies the
identity and skips JWT verification. Wrangler serves a local request under the
deployed hostname, so the host alone cannot distinguish dev from production.
Never set `SYNC_DEV_USER` on the deployed Worker.

### Conflict behavior

Server writes are version-checked. Drawings are merged with
`InstrumentDrawings.merge`; wishlist catalogs are merged by list id, with
entries unioned and the newer list name kept. If a merge is impossible, the
local document is kept rather than discarded. A conflict is a normal,
occasional event, not an error state.

### Privacy

Documents are stored per Access identity in the Durable Object. They are not
end-to-end encrypted, so they are readable by the Cloudflare account that runs
the Worker, just like the Upstox token and Worker logs. Keep the deployment
private as described below.

## Architecture

```text
Rekha PWA (Cloudflare Workers Static Assets)
  │
  ├─ GET /api/bars     → Upstox historical + intraday candles
  ├─ GET /api/quote    → Upstox LTP V3
  ├─ GET /api/quotes   → Upstox LTP V3 for wishlist rows
  ├─ GET /api/search   → Upstox instrument search
  ├─ /api/sync/*       → per-person drawings + wishlist mirror
  └─ GET /api/health   → Worker status

Cloudflare Worker
  ├─ Upstox API (Analytics Token in a Worker secret)
  └─ SyncRoom Durable Object (SQLite; one per Access identity)

PWA
  ├─ UpstoxFeed implements DataFeed:
  │    getBars, searchSymbols, subscribeBars (3-second quote polling)
  ├─ UpstoxQuoteFeed implements QuoteFeed:
  │    getQuotes (/api/quotes, visible wishlist rows)
  ├─ DrawingsSync keeps the chart's per-instrument IndexedDB documents and
  │    the sync store in step
  └─ SyncedWatchlistStore wraps the wishlist repository over IndexedDB
```

- **`worker/index.ts`** — Worker routes and static asset fallback.
- **`worker/access.ts`** — verifies the Cloudflare Access application JWT
  against the team’s published keys, audience and issuer.
- **`worker/sync.ts`** — Access identity, `SyncRoom` Durable Object and the
  revision-checked `/api/sync` routes.
- **`worker/upstox.ts`** — Upstox REST adapter:
  - historical V3 + intraday V3
  - LTP V3 and batched LTP for the wishlist
  - instrument search and instrument-key resolution
- **`src/upstoxFeed.ts`** — browser-side `DataFeed`:
  - history from `/api/bars`
  - quotes from `/api/quote`
  - `CandleBuilder` from OpenAlgo Charts for live bars
- **`src/wishlist.ts`** — creates the synced wishlist store.
- **`src/quoteFeed.ts`** — batch quote source for wishlist rows, one
  `/api/quotes` request per poll.
- **`src/feed.ts`** — chooses demo or Upstox based on `VITE_DATA_SOURCE` and
  supplies the matching quote source.
- **`src/sync/drawings.ts`** — pulls an instrument's drawings when it opens,
  pushes edits, merges conflicts and keeps an offline baseline.
- **`src/sync/watchlist.ts`** — a `WatchlistStore` over IndexedDB that
  hydrates and merges the same wishlist across devices.
- **`vite.config.ts`** — dev/preview proxy `/api` → `127.0.0.1:8787`;
  service worker uses `NetworkOnly` for `/api/`.
- **`wrangler.jsonc`** — Worker + static assets + the `SyncRoom` Durable
  Object migration.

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
node scripts/test-tools.mjs        # all 8 tools, undo/redo, stale/load-error checks
node scripts/test-pwa.mjs          # manifest, service worker, persistence, offline reload
node scripts/test-mobile.mjs       # mobile Draw sheet, interval and symbol switching
node scripts/test-wishlist.mjs     # add, quote, chart and persist wishlist rows
node scripts/test-sync.mjs         # desktop ↔ mobile drawings and wishlist
node scripts/test-sync-merge.mjs   # offline edits on two devices merge, not overwrite
node scripts/test-sync-wishlist.mjs # offline retry and in-flight push queue
node scripts/test-access-jwt.mjs   # Access JWT signature, audience, expiry and service tokens
```

The sync tests need the built app and a local Worker with the sync identity:

```bash
npm run build
npx wrangler dev --port 8788 --local --var SYNC_DEV_USER:local-dev
# in another terminal:
node scripts/test-sync.mjs
node scripts/test-sync-merge.mjs
node scripts/test-sync-wishlist.mjs
```

The sync scripts clear the local sync identity's documents first, then use
isolated browser contexts as separate devices. `test-access-jwt.mjs` runs
without a server.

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
- Sync needs Cloudflare Access and the `ACCESS_TEAM_DOMAIN` /
  `ACCESS_AUDIENCE` Worker variables; without them the app remains local-only.
  A standalone PWA can occasionally lose the Access session on some phones;
  open the app in a browser to sign in again.
- Sync merges by document, not by individual drawing edit. Two people using
  the same Access identity would share one workspace by design.
- A wishlist list deleted on one device while another adds symbols to it can
  reappear after the merge; entries are preserved rather than guessed away.
- Daily/weekly forming bars are approximated from quotes; add intraday
  aggregation if you need exact daily OHLC while the market is open.

## Attribution

- Charting engine: [OpenAlgo Charts](https://github.com/marketcalls/openalgo-charts),
  Apache-2.0. Licence and NOTICE are in `licenses/`.
- Market data: [Upstox Developer API](https://upstox.com/developer/api-documentation/).
- Built with React, Vite and Cloudflare Workers.

Demo candles are synthetic. Nothing here is investment advice.
