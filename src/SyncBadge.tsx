import type { SyncSnapshot } from './sync/status';
import { useSyncSnapshot } from './useSyncSnapshot';

function labelFor(snapshot: SyncSnapshot): string | null {
  switch (snapshot.state) {
    case 'syncing':
      return 'Syncing';
    case 'synced':
      return 'Synced';
    case 'offline':
      return 'Offline';
    case 'unavailable':
      return 'Local only';
    case 'error':
      return 'Sync error';
    default:
      return null;
  }
}

export function SyncBadge() {
  const snapshot = useSyncSnapshot();
  const label = labelFor(snapshot);
  if (!label) return null;

  return (
    <span
      className={`sync-pill sync-pill--${snapshot.state}`}
      title={snapshot.message}
      aria-label={`Sync: ${label}. ${snapshot.message}`}
    >
      <span className="sync-dot" aria-hidden="true" />
      <span className="sync-label">{label}</span>
    </span>
  );
}

export function SyncFootNote() {
  const snapshot = useSyncSnapshot();

  if (snapshot.state === 'unavailable') {
    return <span>Drawings &amp; wishlist save on this device</span>;
  }

  if (snapshot.state === 'offline' || snapshot.state === 'error') {
    return <span>Drawings &amp; wishlist save locally; sync retries when online</span>;
  }

  return <span>Drawings &amp; wishlist sync across devices</span>;
}
