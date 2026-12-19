import { authConfigured, resolveAuth } from './auth';
import {
  handleAuth,
  handleLoginAppEntry,
  handleLoginPage,
} from './authRoutes';
import { handleSync, syncConfigured, SyncRoom } from './sync';
import { LoginThrottle } from './throttle';
import type { Env } from './types';
import {
  UpstoxError,
  handleBars,
  handleQuote,
  handleQuotes,
  handleSearch,
  jsonResponse,
} from './upstox';

export { LoginThrottle, SyncRoom };

function wantsHtml(request: Request): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  return (request.headers.get('accept') ?? '').includes('text/html');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    try {
      if (url.pathname === '/api/health') {
        return jsonResponse({
          status: 'ok',
          service: 'rekha',
          tokenConfigured: Boolean(env.UPSTOX_ANALYTICS_TOKEN),
          authConfigured: authConfigured(env),
          sync: syncConfigured(request, env),
        });
      }

      const authRoute = await handleAuth(request, env);
      if (authRoute) return authRoute;

      if (url.pathname === '/login' || url.pathname === '/login/') {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          return jsonResponse(
            { status: 'error', message: 'Method not allowed' },
            405,
            'no-store',
            { Allow: 'GET, HEAD' },
          );
        }
        return await handleLoginPage(request, env);
      }

      // Login entry and post-login app entry live under /api so a stale
      // pre-login service worker (whose navigation fallback skips /api/*)
      // cannot trap the browser on an old cached app shell.
      if (url.pathname === '/api/login' || url.pathname === '/api/login/') {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          return jsonResponse(
            { status: 'error', message: 'Method not allowed' },
            405,
            'no-store',
            { Allow: 'GET, HEAD' },
          );
        }
        return await handleLoginAppEntry(request, env);
      }

      // Everything below this line, including the app shell and every data
      // API, requires a valid own-login session (or a local dev bypass).
      const identity = await resolveAuth(request, env);
      if (!identity) {
        if (url.pathname.startsWith('/api/')) {
          return jsonResponse(
            {
              status: 'error',
              code: 'auth_required',
              message: 'Sign in required.',
            },
            401,
          );
        }

        if (wantsHtml(request)) {
          return new Response(null, {
            status: 302,
            headers: { Location: '/api/login', 'Cache-Control': 'no-store' },
          });
        }

        return jsonResponse(
          {
            status: 'error',
            code: 'auth_required',
            message: 'Sign in required.',
          },
          401,
        );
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
