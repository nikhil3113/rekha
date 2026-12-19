import { useCallback, useEffect, useRef, useState } from 'react';
import { SessionCalendar, type DataFeed } from 'openalgo-charts';
import 'openalgo-charts/indicators';
import { createWidget, type Widget } from 'openalgo-charts/widget';
import { AccountControl } from './AccountControl';
import { createAxisTimeFormatter, formatAxisPrice } from './axisFormat';
import {
  CHART_INTERVALS,
  CHART_PERSIST_NAMESPACE,
  DEFAULT_CHART_INTERVAL,
  readSavedChartInterval,
} from './chartPreferences';
import { createFeed, type FeedSource } from './feed';
import { SyncBadge, SyncFootNote } from './SyncBadge';
import { DrawingsSync } from './sync/drawings';
import { ToolRail } from './ToolRail';
import { createWishlist } from './wishlist';
import './App.css';

type InstallPromptEvent = Event & {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
};

const NSE_CALENDAR = new SessionCalendar({
  timezone: 'Asia/Kolkata',
  sessions: ['0915-1530:23456'],
});

/**
 * The eight tools the product is built around. Everything else stays out of
 * the rail; the custom toolbar in ToolRail.tsx drives these directly.
 */
const DRAWING_TOOLS = [
  'trend-line',
  'horizontal-ray',
  'brush',
  'date-range',
  'price-range',
  'measure',
  'arrow-up',
  'arrow-down',
] as const;

/**
 * The docked panel is the chart library's watchlist; the product calls it a
 * wishlist. Only the nouns change, so the panel keeps its built-in copy,
 * accessibility labels and behaviour.
 */
const WISHLIST_TEXT: Readonly<Record<string, string>> = {
  'schema.ui.dock.watchlist': 'Wishlist',
  'schema.ui.watchlist.title': 'Wishlist',
  'schema.ui.watchlist.list': 'Wishlist',
  'schema.ui.watchlist.defaultName': 'Wishlist',
  'schema.ui.watchlist.newName': 'Wishlist {number}',
  'schema.ui.watchlist.newList': 'New wishlist',
  'schema.ui.watchlist.renameList': 'Rename wishlist',
  'schema.ui.watchlist.deleteList': 'Delete wishlist',
  'schema.ui.watchlist.empty.none': 'No wishlist yet. Add a stock to start one.',
  'schema.ui.watchlist.empty.list': 'This wishlist is empty. Add the chart symbol or type one above.',
  'schema.ui.watchlist.inList': 'Already in this wishlist',
  'schema.ui.watchlist.duplicate': '{name} is already in this wishlist',
  'schema.ui.watchlist.conflict':
    'The wishlist changed in another session. The saved list is shown.',
  'schema.ui.watchlist.loadFailed': 'Wishlist could not load: {error}',
};

function translateWishlist(key: string, fallback: string): string {
  return WISHLIST_TEXT[key] ?? fallback;
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" aria-hidden="true">
      <path
        d="M12 3v11m0 0 4-4m-4 4-4-4M5 17v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BrandIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
      <path
        d="M4 17.5 9.2 11l3.6 3.3L20 5.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M4 21h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".45" />
    </svg>
  );
}

function WishlistIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true">
      <path
        d="m12 3.6 2.7 5.5 6 .9-4.35 4.2 1.03 6-5.38-2.83-5.38 2.83 1.03-6L3.3 10l6-.9L12 3.6Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function App() {
  const terminalRef = useRef<HTMLDivElement | null>(null);
  const widgetRef = useRef<Widget | null>(null);
  const [widget, setWidget] = useState<Widget | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedSource, setFeedSource] = useState<FeedSource>('demo');
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone);

  useEffect(() => {
    const handlePrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const handleInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handlePrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handlePrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  useEffect(() => {
    const container = terminalRef.current;
    if (!container) return;

    let disposed = false;
    let created: Widget | null = null;
    let drawingSync: DrawingsSync | null = null;
    let disposeFeed: () => void = () => undefined;
    let disposeWishlist: () => void = () => undefined;
    let disposeAxisReset: () => void = () => undefined;

    const start = async () => {
      const savedInterval = await readSavedChartInterval().catch(() => null);
      if (disposed) return;
      const interval = savedInterval ?? DEFAULT_CHART_INTERVAL;

      try {
        const bundle = createFeed();
        disposeFeed = bundle.dispose;
        setFeedSource(bundle.source);

        const wishlist = createWishlist();
        disposeWishlist = wishlist.dispose;

        if (import.meta.env.DEV) {
          (window as Window & { __rekhaFeed?: DataFeed }).__rekhaFeed = bundle.feed;
        }

        created = createWidget(container, {
          feed: bundle.feed,
          symbol: 'NIFTY 50',
          exchange: 'NSE',
          interval,
          intervals: CHART_INTERVALS,
          theme: 'dark',
          locale: 'en-IN',
          timezone: 'Asia/Kolkata',
          priceFormatter: formatAxisPrice,
          sessionCalendar: NSE_CALENDAR,
          persist: CHART_PERSIST_NAMESPACE,
          branding: false,
          mobile: 'auto',
          rail: { tools: [...DRAWING_TOOLS] },
          topbar: true,
          statusline: true,
          bottombar: true,
          indicators: true,
          lookbackBars: 500,
          translate: translateWishlist,
          watchlist: {
            store: wishlist.store,
            quotes: bundle.quotes,
            pollMs: 5000,
            staleAfterMs: 60_000,
          },
        });
        widgetRef.current = created;
        setWidget(created);

        // A small, stable hook for e2e tests and power-user debugging. It holds
        // no credentials; the widget owns the chart and its local drawings.
        (window as Window & { __rekha?: Widget }).__rekha = created;

        const widget = created;
        const chart = widget.chart;
        chart.setTimeFormatter(
          createAxisTimeFormatter(() => ({ chart, interval: widget.interval() })),
        );

        // TradingView resets only the price axis on a double-click of that axis;
        // the library's default double-click resets the time viewport too. Claim
        // the gesture when it lands on a price axis and re-fit just that scale.
        disposeAxisReset = chart.on('dblclick', (event) => {
          if (event.handled) return;
          const slot = chart
            .priceAxisLayout(event.paneIndex)
            .find((axis) => event.x >= axis.x && event.x < axis.x + axis.width);
          if (!slot) return;
          event.handled = true;
          chart.setPriceAxisAutoFit(event.paneIndex, slot.scaleId, true);
        });

        drawingSync = new DrawingsSync(created);

        created.ready
          .then(() => {
            if (disposed) return;
            setReady(true);
            void drawingSync?.start();
          })
          .catch((reason: unknown) => {
            if (!disposed) setError(reason instanceof Error ? reason.message : String(reason));
          });
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    };

    void start();

    return () => {
      disposed = true;
      drawingSync?.stop();
      disposeAxisReset();
      created?.destroy();
      disposeWishlist();
      disposeFeed();
      widgetRef.current = null;
      setWidget(null);
    };
  }, []);

  const handleInstall = useCallback(async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstalled(true);
    }
    setInstallPrompt(null);
  }, [installPrompt]);

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark">
            <BrandIcon />
          </span>
          <div className="brand-copy">
            <div className="brand-title-row">
              <h1>Rekha</h1>
              {feedSource === 'upstox' ? (
                <span className="live-pill" title="Live NSE data via Upstox">
                  LIVE
                </span>
              ) : (
                <span className="demo-pill" title="Deterministic demo candles">
                  DEMO
                </span>
              )}
            </div>
            <p>Focused NSE charting. Draw, measure, sync.</p>
          </div>
        </div>

        <div className="header-actions">
          <SyncBadge />
          <AccountControl />

          <button
            type="button"
            className="wishlist-button"
            title="Wishlist"
            aria-label="Open wishlist"
            onClick={() => widget?.openWatchlist()}
            disabled={!ready || !widget}
          >
            <WishlistIcon />
            <span>Wishlist</span>
          </button>

          {!installed && installPrompt ? (
            <button type="button" className="install-button" onClick={handleInstall}>
              <DownloadIcon />
              <span>Install app</span>
            </button>
          ) : installed ? (
            <span className="installed-pill">
              <span className="installed-dot" />
              Installed
            </span>
          ) : (
            <span className="offline-pill">
              {feedSource === 'upstox' ? 'Upstox feed' : 'Works offline'}
            </span>
          )}
        </div>
      </header>

      <main className="chart-shell">
        <ToolRail widget={widget} />

        <div className="widget-host">
          <div id="terminal" ref={terminalRef} />

          {!ready && !error ? (
            <div className="loading-overlay" role="status" aria-live="polite">
              <div className="loading-card">
                <span className="spinner" />
                <div>
                  <strong>Preparing your chart</strong>
                  <span>
                    {feedSource === 'upstox'
                      ? 'Connecting to Upstox…'
                      : 'Loading simulated NSE candles…'}
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          {error ? (
            <div className="error-overlay" role="alert">
              <div className="error-card">
                <h2>Chart could not start</h2>
                <p>{error}</p>
                <button type="button" onClick={() => window.location.reload()}>
                  Reload
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </main>

      <footer className="app-footer">
        <span>
          {feedSource === 'upstox'
            ? 'Live NSE data via Upstox. Not investment advice.'
            : 'Simulated NSE candles for product testing. Not live market data and not investment advice.'}
        </span>
        <span className="footer-meta">
          <SyncFootNote />
          <span className="footer-separator">·</span>
          <a href="https://github.com/marketcalls/openalgo-charts" target="_blank" rel="noreferrer">
            Charts by OpenAlgo Charts (Apache-2.0)
          </a>
        </span>
      </footer>
    </div>
  );
}
