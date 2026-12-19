const LOGIN_ENTRY_PATHS = new Set(['/api/login', '/api/login/']);
const PING_TYPE = 'rekha:sw-ping';
const PONG_TYPE = 'rekha:sw-pong';

function askWorker(worker: ServiceWorker): Promise<boolean> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(false), 600);

    channel.port1.onmessage = (event: MessageEvent) => {
      window.clearTimeout(timer);
      const data = event.data as { type?: unknown } | null;
      resolve(Boolean(data && data.type === PONG_TYPE));
    };

    try {
      worker.postMessage({ type: PING_TYPE }, [channel.port2]);
    } catch {
      window.clearTimeout(timer);
      resolve(false);
    }
  });
}

function waitForControllerChange(
  previous: ServiceWorker,
  timeoutMs: number,
): Promise<ServiceWorker | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (worker: ServiceWorker | null) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      navigator.serviceWorker.removeEventListener('controllerchange', onChange);
      resolve(worker);
    };
    const onChange = () => {
      const next = navigator.serviceWorker.controller;
      if (next && next !== previous) finish(next);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    navigator.serviceWorker.addEventListener('controllerchange', onChange);
    if (
      navigator.serviceWorker.controller &&
      navigator.serviceWorker.controller !== previous
    ) {
      finish(navigator.serviceWorker.controller);
    }
  });
}

/**
 * `/api/login` is both the login page and the post-login app entry. It sits
 * under `/api` so an older service worker (built before the login gate, whose
 * navigation fallback excludes `/api/*`) lets the request reach the Worker.
 *
 * Once a worker that answers the ping controls the page, move back to `/`
 * so the app runs at its normal URL and stays available offline.
 */
export function normalizeLoginEntryPath(): void {
  if (!LOGIN_ENTRY_PATHS.has(window.location.pathname)) return;

  const clean = () => {
    if (LOGIN_ENTRY_PATHS.has(window.location.pathname)) {
      window.history.replaceState(null, '', '/');
    }
  };

  if (!('serviceWorker' in navigator)) {
    clean();
    return;
  }

  const initialController = navigator.serviceWorker.controller;
  if (!initialController) {
    clean();
    return;
  }

  void (async () => {
    let controller: ServiceWorker | null = initialController;

    while (controller) {
      if (await askWorker(controller)) {
        clean();
        return;
      }

      // An older worker is still in control. Fetch the current `/sw.js`
      // (now that the login cookie exists) and wait for skipWaiting +
      // clientsClaim to hand control over.
      const registration = await navigator.serviceWorker
        .getRegistration('/')
        .catch(() => undefined);
      try {
        await registration?.update();
      } catch {
        // Keep the /api/login URL; the app still works if the update fails.
      }

      controller = await waitForControllerChange(controller, 10_000);
    }
  })().catch(() => undefined);
}
