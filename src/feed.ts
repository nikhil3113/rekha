import type { DataFeed, QuoteFeed } from 'openalgo-charts';
import { DemoFeed } from './demoFeed';
import { UpstoxQuoteFeed } from './quoteFeed';
import { UpstoxFeed } from './upstoxFeed';

export type FeedSource = 'demo' | 'upstox';

export type FeedBundle = {
  feed: DataFeed;
  quotes: QuoteFeed;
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
      quotes: new UpstoxQuoteFeed(),
      source,
      dispose: () => undefined,
    };
  }

  const feed = new DemoFeed();
  return {
    feed,
    quotes: feed,
    source,
    dispose: () => undefined,
  };
}
