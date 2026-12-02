/**
 * Weekly update subscriptions.
 *  POST {email, website}  public form: emails a confirmation link (double opt-in); 5 per hour per address/IP
 *  GET ?c=token           confirm
 *  GET ?u=id&t=sig        unsubscribe (link in every email);  POST ?u=&t= one-click unsubscribe (List-Unsubscribe-Post)
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { storeReady, rateLimited } from '../../lib/store';
import { askToSubscribe, confirmSubscribe, checkUnsub, unsubscribeId } from '../../lib/newsletter';
export const prerender = false;

const page = (title: string, text: string) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui,sans-serif;font-size:19px;line-height:1.5;max-width:36rem;margin:3rem auto;padding:0 1rem"><h1>${title}</h1><p>${text}</p><p><a href="/">Back to Sanatan Facts</a></p>`,
  { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

export const GET: APIRoute = async ({ url }) => {
  if (!storeReady()) return page('Not available', 'Please try again later.');
  const c = url.searchParams.get('c'); const u = url.searchParams.get('u') ?? ''; const t = url.searchParams.get('t') ?? '';
  if (c) return (await confirmSubscribe(c)) ? page('You are subscribed 🙏', 'You will get the Sanatan Facts weekly update. Every email has a link to stop it.') : page('Link expired', 'This link has expired or was already used. Please subscribe again.');
  if (u && checkUnsub(u, t)) { await unsubscribeId(u); return page('Unsubscribed', 'You will not get the weekly update any more.'); }
  return page('Link not valid', 'This link is not valid.');
};

const Body = z.object({ email: z.string().trim().toLowerCase().email().max(200), website: z.string().max(0).optional().or(z.literal('')) });
export const POST: APIRoute = async ({ request, url, clientAddress }) => {
  if (!storeReady()) return Response.json({ error: 'Not available yet.' }, { status: 503 });
  const u = url.searchParams.get('u') ?? ''; const t = url.searchParams.get('t') ?? '';
  if (u) { if (checkUnsub(u, t)) await unsubscribeId(u); return new Response('ok'); }
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: 'Please enter a valid email address.' }, { status: 400 });
  if (p.data.website) return Response.json({ ok: true });
  if (await rateLimited(`news:${clientAddress ?? 'x'}`, 5) || await rateLimited(`news:${p.data.email}`, 3, 86400)) return Response.json({ error: 'Please try again later.' }, { status: 429 });
  await askToSubscribe(p.data.email).catch((e) => console.error('newsletter confirm failed', (e as Error).message));
  return Response.json({ ok: true, message: 'Please check your email and click the link to confirm.' });
};
