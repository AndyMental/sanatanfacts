/** Anyone signed in can ask for their data to be deleted. The request goes to the super admin (or a data steward). */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { whoFrom } from '../../lib/auth';
import { redis, storeReady, rateLimited } from '../../lib/store';
import type { DeletionRequest } from '../../lib/roles';

export const prerender = false;
const Body = z.object({ reason: z.string().trim().max(1000).default(''), cancel: z.boolean().default(false) });
const json = (status: number, data: unknown) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (!storeReady()) return json(503, { error: 'Not configured.' });
  const b = Body.safeParse(await request.json().catch(() => ({})));
  if (!b.success) return json(400, { error: 'Please check the form.' });
  const who = await whoFrom(request);
  if (!who) return json(401, { error: 'Your sign-in has expired. Please sign in again.' });
  if (await rateLimited(`del:${who.contributor}`, 5)) return json(429, { error: 'Too many requests. Please try again later.' });
  const c = who.contributor;
  const audit = (action: string) => ['LPUSH', 'audit', JSON.stringify({ ts: new Date().toISOString(), actor: c, action, subject: `person:${c}` })];
  if (b.data.cancel) {
    await redis(['DEL', `delreq:${c}`], ['ZREM', 'delreqs', c], audit('delete.cancelled'));
    return json(200, { request: null });
  }
  const r: DeletionRequest = { contributor: c, name: who.name, at: new Date().toISOString(), status: 'open', ...(b.data.reason ? { reason: b.data.reason } : {}) };
  await redis(['SET', `delreq:${c}`, JSON.stringify(r)], ['ZADD', 'delreqs', Date.now(), c], audit('delete.requested'));
  return json(201, { request: { at: r.at, status: r.status } });
};
