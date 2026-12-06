import type { SyncRoom } from './sync';

export interface Env {
  ASSETS: Fetcher;
  UPSTOX_ANALYTICS_TOKEN: string;
  UPSTOX_BASE_URL?: string;
  SYNC: DurableObjectNamespace<SyncRoom>;
  /** Local-only sync identity when no Cloudflare Access JWT is present. */
  SYNC_DEV_USER?: string;
  /** Cloudflare Access team domain, e.g. team.cloudflareaccess.com. */
  ACCESS_TEAM_DOMAIN?: string;
  /** Cloudflare Access application audience (AUD) tag. */
  ACCESS_AUDIENCE?: string;
}
