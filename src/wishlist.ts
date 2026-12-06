import {
  WatchlistRepository,
  createIndexedDbWatchlistStorage,
  createMemoryWatchlistStorage,
} from 'openalgo-charts/workspace';

export type WishlistBundle = {
  store: WatchlistRepository;
  dispose: () => void;
};

const DATABASE_NAME = 'rekha-wishlist';
const NAMESPACE = 'wishlist';

/**
 * The wishlist sits on the workspace's revision-checked watchlist store, so
 * the widget's docked panel can create, rename, reorder and persist lists.
 * IndexedDB keeps it on the device beside the chart layout; a browser without
 * IndexedDB falls back to a list that lasts for the session.
 */
export function createWishlist(): WishlistBundle {
  if (typeof indexedDB === 'undefined') {
    return {
      store: new WatchlistRepository(createMemoryWatchlistStorage(), NAMESPACE),
      dispose: () => undefined,
    };
  }

  const storage = createIndexedDbWatchlistStorage(indexedDB, DATABASE_NAME);
  return {
    store: new WatchlistRepository(storage, NAMESPACE),
    dispose: () => {
      void storage.close();
    },
  };
}
