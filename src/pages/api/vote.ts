/** Upvote / downvote any entry or misconception. One vote per signed-in person per item. */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { verifyGoogle } from '../../lib/auth';
import { vote, rateLimited, storeReady } from '../../lib/store';
export const prerender = false;
const Body = z.object({ credential: z.string(), item: z.string().regex(/^(facts|dictionary)\/[a-z0-9-]{1,80}(#[a-z0-9-]{1,40})?$/), dir: z.union([z.literal(1), z.literal(-1), z.literal(0)]) });
export const POST: APIRoute = async ({ request }) => {
  if (!storeReady()) return Response.json({ error: 'Voting is not configured yet.' }, { status: 503 });
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: 'Invalid vote' }, { status: 400 });
  const who = await verifyGoogle(p.data.credential);
  if (!who) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  if (await rateLimited(`${who.contributor}:vote`, 300)) return Response.json({ error: 'Slow down a little.' }, { status: 429 });
  return Response.json({ item: p.data.item, tally: await vote(p.data.item, who.contributor, p.data.dir) });
};
