import { handleSync, resolveSyncUser, SyncRoom } from './sync';
import type { Env } from './types';
import {
  UpstoxError,
  handleBars,
  handleQuote,
  handleQuotes,
  handleSearch,
  jsonResponse,
} from './upstox';

export { SyncRoom };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    try {
      if (url.pathname === '/api/health') {
        return jsonResponse({
          status: 'ok',
          service: 'rekha',
          tokenConfigured: Boolean(env.UPSTOX_ANALYTICS_TOKEN),
          sync: Boolean(resolveSyncUser(request, env)),
        });
      }

      if (url.pathname === '/api/bars') {
        return await handleBars(request, env);
      }

      if (url.pathname === '/api/quote') {
        return await handleQuote(request, env);
      }

      if (url.pathname === '/api/quotes') {
        return await handleQuotes(request, env);
      }

      if (url.pathname === '/api/search') {
        return await handleSearch(request, env);
      }

      if (url.pathname === '/api/sync' || url.pathname.startsWith('/api/sync/')) {
        return await handleSync(request, env);
      }

      if (url.pathname.startsWith('/api/')) {
        return jsonResponse({ status: 'error', message: 'Not found' }, 404);
      }

      return env.ASSETS.fetch(request);
    } catch (error) {
      if (error instanceof UpstoxError) {
        return jsonResponse({ status: 'error', message: error.message }, error.status);
      }

      console.error(error);
      return jsonResponse(
        { status: 'error', message: 'Unexpected server error' },
        500,
      );
    }
  },
} satisfies ExportedHandler<Env>;
