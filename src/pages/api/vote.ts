/** Upvote / downvote any entry, misconception, or a suggestion waiting for review (`sub/{id}`). One vote per signed-in person per item. */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { whoFrom } from '../../lib/auth';
import { vote, rateLimited, storeReady, redis, type Submission } from '../../lib/store';
export const prerender = false;
const Body = z.object({ item: z.string().regex(/^((facts|dictionary)\/[a-z0-9-]{1,80}(#[a-z0-9-]{1,40})?|sub\/[A-Za-z0-9_-]{1,40})$/), dir: z.union([z.literal(1), z.literal(-1), z.literal(0)]) });
export const POST: APIRoute = async ({ request }) => {
  if (!storeReady()) return Response.json({ error: 'Voting is not configured yet.' }, { status: 503 });
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: 'Invalid vote' }, { status: 400 });
  const who = await whoFrom(request);
  if (!who) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  if (await rateLimited(`${who.contributor}:vote`, 300)) return Response.json({ error: 'Slow down a little.' }, { status: 429 });
  if (p.data.item.startsWith('sub/')) {
    const [raw] = await redis<string | null>(['GET', `sub:${p.data.item.slice(4)}`]);
    const s = raw ? (JSON.parse(raw) as Submission) : null;
    if (!s || s.hidden || s.status !== 'pending') return Response.json({ error: 'Voting is open only while a suggestion waits for review.' }, { status: 409 });
    if (s.contributor === who.contributor) return Response.json({ error: 'You cannot vote on your own suggestion.' }, { status: 400 });
  }
  return Response.json({ item: p.data.item, tally: await vote(p.data.item, who.contributor, p.data.dir) });
};
