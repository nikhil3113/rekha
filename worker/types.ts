import type { SyncRoom } from './sync';
import type { LoginThrottle } from './throttle';

export interface Env {
  ASSETS: Fetcher;
  UPSTOX_ANALYTICS_TOKEN: string;
  UPSTOX_BASE_URL?: string;
  SYNC: DurableObjectNamespace<SyncRoom>;
  AUTH_GUARD: DurableObjectNamespace<LoginThrottle>;
  /**
   * Local-only sync identity used when login secrets are not configured.
   * Never set it on the deployed Worker.
   */
  SYNC_DEV_USER?: string;
  /** PBKDF2-SHA256 hash of the owner password (see scripts/create-auth-secrets.mjs). */
  AUTH_PASSWORD_HASH?: string;
  /** Secret key that signs the HttpOnly session cookie. */
  AUTH_SECRET?: string;
  /**
   * Stable owner identity for sync, default "owner". Set it to the email used
   * with the old Cloudflare Access app to keep already-synced documents.
   */
  AUTH_OWNER?: string;
}
