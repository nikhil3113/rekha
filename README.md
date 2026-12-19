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
  Object when you are signed in. Offline edits stay local and merge when the
  device reconnects.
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

`SYNC_DEV_USER` is a local-only identity used while no login secrets are
configured. Wrangler serves local requests under the deployed route, so this
variable is what tells the Worker the request is a development one. Never set
it on the deployed Worker; production identity comes from the own-login session
cookie. Setting `AUTH_PASSWORD_HASH` and `AUTH_SECRET` in `.dev.vars` turns the
real login on locally too. Restart `npm run dev:worker` after changing
`.dev.vars`.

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

Generate the login secrets (asks for a password twice, or reads
`REKHA_PASSWORD`):

```bash
node scripts/create-auth-secrets.mjs
# prints AUTH_PASSWORD_HASH=... and AUTH_SECRET=...
```

Deploy:

```bash
npm run build
npx wrangler secret put UPSTOX_ANALYTICS_TOKEN
npx wrangler secret put AUTH_PASSWORD_HASH
npx wrangler secret put AUTH_SECRET
# optional: npx wrangler secret put AUTH_OWNER
npm run deploy
```

The login values can also be set in the dashboard under **Settings → Variables
and Secrets**. `AUTH_PASSWORD_HASH` and `AUTH_SECRET` are required: until both
exist the deployed app stays locked on the sign-in page. `AUTH_OWNER` is
optional (default `owner`); set it to the email the old Cloudflare Access
application used if you want existing synced documents to stay visible.

`wrangler.jsonc` serves the PWA from `./dist`, routes `/api/*` to the Worker and
uses the SPA fallback for client-side routes. It also binds the custom domain:

```jsonc
"routes": [{ "pattern": "rekha.nikchavan.dev", "custom_domain": true }],
```

The domain must already be active in the same Cloudflare account. Deploying the
route creates the DNS record and certificate automatically. `workers.dev` is
disabled by default once a route is present, so the only public entry point is
`rekha.nikchavan.dev`.

`wrangler.jsonc` also declares the `SyncRoom` and `LoginThrottle` Durable
Object migrations, so the same deploy creates both namespaces. No separate D1
or KV resource is needed.

### 5. Sign in with the owner password

Upstox’s API policy allows market data for **your own private use only**. Do not
make this deployment public; the owner password is the only gate, so use a
strong, unique passphrase.

The Worker itself gates the app shell and every `/api/*` route; Cloudflare
Access is not used. Set the two login secrets from step 4, redeploy, and open
the app in a private browser window.

What this does:

- `/login` and `/api/login` are the only pages an unauthenticated browser
  sees. The app shell, assets, Upstox endpoints and sync APIs all require the
  session cookie. `/api/login` also serves the app shell once signed in, so a
  stale pre-login service worker (which skips `/api/*` navigations) cannot trap
  the browser on the old cached shell.
- The session is an `HttpOnly`, `SameSite=Lax` cookie (also `Secure` over
  HTTPS), signed with HMAC-SHA256 and valid for 30 days. It renews while you use
  the app.
- Wrong passwords are throttled per IP: 10 failures within 15 minutes lock that
  IP for 15 minutes.
- **Log out** in the app header clears the cookie. Rotating `AUTH_SECRET` signs
  out every device.
- The login form works inside an installed PWA; there is no Cloudflare Access
  redirect to lose in standalone mode.
- Remove the old Cloudflare Access application in **Zero Trust → Access →
  Applications** so visitors reach the Worker's own login directly. The Worker
  no longer reads `Cf-Access-Jwt-Assertion`, `ACCESS_TEAM_DOMAIN` or
  `ACCESS_AUDIENCE`.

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

Production identity comes from the **own-login session cookie**. The Worker
verifies its HMAC-SHA256 signature and lifetime, and checks that its subject
matches `AUTH_OWNER` (default `owner`). It does not trust any email or client
headers on their own.

Set these on the deployed Worker under **Settings → Variables and Secrets**:

```dotenv
AUTH_PASSWORD_HASH=pbkdf2-sha256$100000$...$...
AUTH_SECRET=your_random_signing_secret
# Optional: keep the workspace from the old Cloudflare Access login:
AUTH_OWNER=you@example.com
```

- Generate the password hash and signing secret with
  `node scripts/create-auth-secrets.mjs`; it requires a password of at least
  12 characters.
- `AUTH_OWNER` names the person’s Durable Object. Set it to the lowercased
  email the old Access application used to keep existing synced drawings and
  wishlist; otherwise everything starts in the `owner` workspace.
- PBKDF2 verification runs inside the `LoginThrottle` Durable Object, whose
  invocations have the Durable Objects CPU budget (30 s default) rather than
  the Workers Free plan's 10 ms per-request CPU limit. The outer Worker only
  does JSON parsing, throttling dispatch and cheap HMAC session signing.
- Without both `AUTH_PASSWORD_HASH` and `AUTH_SECRET`, production stays locked:
  the login page reports that sign-in is not configured and `/api/health`
  returns `authConfigured: false`. Sync stays off too.
- For local development, when those two secrets are absent from `.dev.vars`,
  local requests run as `SYNC_DEV_USER` (or `local-dev`). Adding the auth
  secrets locally enforces the real login page. Never set `SYNC_DEV_USER` on
  the deployed Worker.
- An invalid or missing session returns `401`. Sessions are stateless; changing
  `AUTH_SECRET` revokes every session. There is no email password-reset flow:
  rerun the secret generator and update the Worker secrets.

### Conflict behavior

Server writes are version-checked. Drawings are merged with
`InstrumentDrawings.merge`; wishlist catalogs are merged by list id, with
entries unioned and the newer list name kept. If a merge is impossible, the
local document is kept rather than discarded. A conflict is a normal,
occasional event, not an error state.

### Privacy

Documents are stored per signed-in owner identity in the Durable Object. They
are not end-to-end encrypted, so they are readable by the Cloudflare account
that runs the Worker, just like the Upstox token and Worker logs. Keep the
deployment private as described below.

## Architecture

```text
Rekha PWA (Cloudflare Workers Static Assets)
  │
  ├─ GET /login        → self-contained sign-in page (public)
  ├─ GET /api/login    → sign-in page, or app shell once signed in (upgrade-safe entry)
  ├─ /api/auth/*       → owner password login / logout / session probe
  ├─ GET /api/bars     → Upstox historical + intraday candles (session required)
  ├─ GET /api/quote    → Upstox LTP V3 (session required)
  ├─ GET /api/quotes   → Upstox LTP V3 for wishlist rows (session required)
  ├─ GET /api/search   → Upstox instrument search (session required)
  ├─ /api/sync/*       → per-person drawings + wishlist mirror (session required)
  └─ GET /api/health   → Worker status (public)

Cloudflare Worker
  ├─ /login, /api/login + session cookie gate for the app shell and /api/*
  ├─ Upstox API (Analytics Token in a Worker secret)
  ├─ LoginThrottle Durable Object (SQLite; failed-login counters)
  └─ SyncRoom Durable Object (SQLite; one per signed-in identity)

PWA
  ├─ UpstoxFeed implements DataFeed:
  │    getBars, searchSymbols, subscribeBars (3-second quote polling)
  ├─ UpstoxQuoteFeed implements QuoteFeed:
  │    getQuotes (/api/quotes, visible wishlist rows)
  ├─ DrawingsSync keeps the chart's per-instrument IndexedDB documents and
  │    the sync store in step
  └─ SyncedWatchlistStore wraps the wishlist repository over IndexedDB
```

- **`worker/index.ts`** — Worker routes, own-login gate and static asset
  fallback.
- **`worker/auth.ts`** — PBKDF2-SHA256 password verification, HMAC session
  cookie signing/checking, and identity resolution (session or local dev).
- **`worker/authRoutes.ts`** — `/api/auth/login`, `/logout`, `/session`
  handlers, `/login` and `/api/login` responses and login throttle calls.
- **`worker/loginPage.ts`** — self-contained sign-in page HTML/CSS/JS served
  by the Worker.
- **`worker/throttle.ts`** — `LoginThrottle` Durable Object: per-IP failure
  counters, login lockout and PBKDF2 password verification off the outer
  Worker's 10 ms Free-plan CPU budget.
- **`worker/sync.ts`** — signed-in identity, `SyncRoom` Durable Object and the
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
- **`wrangler.jsonc`** — Worker + static assets + the `SyncRoom` and
  `LoginThrottle` Durable Object migrations.
- **`src/AccountControl.tsx`** — session probe that redirects expired/cached
  sessions to `/api/login` and the header **Log out** button.
- **`src/serviceWorkerEntry.ts`** — after signing in through `/api/login`,
  refreshes the service worker and moves the URL back to `/` once the current
  worker controls the page.
- **`public/sw-extra.js`** — tiny message handler in the generated service
  worker used by the entry check.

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
node scripts/test-auth.mjs        # password hash, session cookie, gate and login page
node scripts/test-login-http.mjs  # login/logout/session/rate-limit HTTP flow
```

The sync tests need the built app and a local Worker with the sync identity
(login secrets absent from `.dev.vars`, so the local dev bypass applies):

```bash
npm run build
npx wrangler dev --port 8788 --local --var SYNC_DEV_USER:local-dev
# in another terminal:
node scripts/test-sync.mjs
node scripts/test-sync-merge.mjs
node scripts/test-sync-wishlist.mjs
```

The sync scripts clear the local sync identity's documents first, then use
isolated browser contexts as separate devices. `test-auth.mjs` runs without a
server. `test-login-http.mjs` needs a local Worker with login secrets configured
and running (for example on port 8790). By default it expects
`REKHA_URL=http://127.0.0.1:8790`, `REKHA_TEST_OWNER=owner`, and a hash of the
passphrase `correct horse battery staple`; point `REKHA_URL`,
`REKHA_TEST_PASSWORD` and `REKHA_TEST_OWNER` at that Worker if you use other
values.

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
- Sync is tied to the single owner login; there is no multi-user support or
  public signup, and every device with the owner password shares one workspace
  by design. Rotating `AUTH_SECRET` signs out every device.
- There is no email password-reset flow. To change the owner password, rerun
  `node scripts/create-auth-secrets.mjs` and update `AUTH_PASSWORD_HASH` (and
  `AUTH_SECRET` to sign out existing sessions).
- An installed PWA caches the app shell for offline use. After logout or session
  expiry while online, the cached shell can appear briefly before the session
  probe redirects to `/api/login`; API requests are rejected with `401`
  meanwhile.
- A browser or installed PWA still running the service worker from before the
  login gate would otherwise serve the old cached shell for `/` and `/login`.
  Open `/api/login` once and sign in: that path bypasses the old worker,
  installs the current service worker through the authenticated session, and
  moves back to `/`. Clearing site data once also works.
- Sync merges by document, not by individual drawing edit. Two people using
  the same owner login would share one workspace by design.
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
