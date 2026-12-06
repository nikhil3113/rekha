import type { SyncRoom } from './sync';

export interface Env {
  ASSETS: Fetcher;
  UPSTOX_ANALYTICS_TOKEN: string;
  UPSTOX_BASE_URL?: string;
  SYNC: DurableObjectNamespace<SyncRoom>;
  /** Local-only sync identity when no Cloudflare Access header is present. */
  SYNC_DEV_USER?: string;
}
