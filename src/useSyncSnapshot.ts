import { useEffect, useState } from 'react';
import {
  getSyncSnapshot,
  subscribeSync,
  type SyncSnapshot,
} from './sync/status';

export function useSyncSnapshot(): SyncSnapshot {
  const [snapshot, setSnapshot] = useState<SyncSnapshot>(getSyncSnapshot);

  useEffect(() => subscribeSync(setSnapshot), []);

  return snapshot;
}
