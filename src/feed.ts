import type { DataFeed } from 'openalgo-charts';
import { DemoFeed } from './demoFeed';
import { UpstoxFeed } from './upstoxFeed';

export type FeedSource = 'demo' | 'upstox';

export type FeedBundle = {
  feed: DataFeed;
  source: FeedSource;
  dispose: () => void;
};

export function createFeed(): FeedBundle {
  const source: FeedSource =
    (import.meta.env.VITE_DATA_SOURCE ?? 'demo').toLowerCase() === 'upstox'
      ? 'upstox'
      : 'demo';

  if (source === 'upstox') {
    return {
      feed: new UpstoxFeed(),
      source,
      dispose: () => undefined,
    };
  }

  return {
    feed: new DemoFeed(),
    source,
    dispose: () => undefined,
  };
}
