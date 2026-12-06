export type SyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'unavailable'
  | 'error';

export type SyncSnapshot = {
  state: SyncState;
  message: string;
  at: number;
};

let snapshot: SyncSnapshot = {
  state: 'idle',
  message: 'Sync starts when the chart is ready',
  at: 0,
};

const listeners = new Set<(snapshot: SyncSnapshot) => void>();

export function getSyncSnapshot(): SyncSnapshot {
  return snapshot;
}

export function subscribeSync(
  listener: (snapshot: SyncSnapshot) => void,
): () => void {
  listeners.add(listener);
  listener(snapshot);
  return () => {
    listeners.delete(listener);
  };
}

export function setSyncState(state: SyncState, message: string): void {
  if (snapshot.state === state && snapshot.message === message) return;
  snapshot = { state, message, at: Date.now() };
  for (const listener of listeners) listener(snapshot);
}

export function noteSyncSuccess(message = 'Drawings and wishlist are in sync'): void {
  setSyncState('synced', message);
}

export function noteSyncFailure(error: unknown): void {
  if (error instanceof Error && error.name === 'SyncUnavailableError') {
    setSyncState(
      'unavailable',
      error.message || 'Sign in through Cloudflare Access to sync across devices',
    );
    return;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setSyncState('offline', 'Offline. Changes stay on this device and sync later');
    return;
  }

  if (error instanceof Error && error.name === 'SyncNetworkError') {
    setSyncState('unavailable', error.message);
    return;
  }

  const reason = error instanceof Error ? error.message : String(error);
  setSyncState('error', reason);
}
