import { SyncedWatchlistStore } from './sync/watchlist';

export type WishlistBundle = {
  store: SyncedWatchlistStore;
  dispose: () => void;
};

/**
 * The wishlist is the workspace's revision-checked watchlist catalog, with a
 * cloud mirror on top. IndexedDB keeps it usable offline; when the sync
 * Worker is configured, changes are pushed in the background and another
 * device's lists are pulled when the panel opens.
 */
export function createWishlist(): WishlistBundle {
  const store = new SyncedWatchlistStore();
  return {
    store,
    dispose: () => {
      void store.close();
    },
  };
}
