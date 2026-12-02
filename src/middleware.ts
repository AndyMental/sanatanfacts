/**
 * Cross-site request check (OWASP: CSRF). Browsers always send an Origin header on cross-site POSTs; any
 * state-changing API call whose Origin is not this site is refused. Server-to-server callers that send no
 * Origin (Resend and WhatsApp webhooks, the apply bot, scheduled jobs, one-click unsubscribe) are checked by
 * their own signatures or keys instead. Better Auth checks its own routes against trustedOrigins.
 */
import { defineMiddleware } from 'astro:middleware';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const onRequest = defineMiddleware(async ({ request, url }, next) => {
  if (UNSAFE.has(request.method) && url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/auth/')) {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) {
      let host = ''; try { host = new URL(origin).host; } catch { /* bad origin */ }
      // the same site under its other names (www, preview aliases) is fine: same host header as the request
      if (host !== request.headers.get('host')) return new Response(JSON.stringify({ error: 'Cross-site request refused.' }), { status: 403, headers: { 'content-type': 'application/json' } });
    }
  }
  const res = await next();
  if (url.pathname.startsWith('/api/') && !res.headers.has('x-content-type-options')) {
    try { res.headers.set('x-content-type-options', 'nosniff'); } catch { /* immutable headers */ }
  }
  return res;
});
