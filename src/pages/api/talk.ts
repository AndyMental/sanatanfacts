/** Live talk thread + vote tallies for one entry. Public, cached briefly at the CDN. */
import type { APIRoute } from 'astro';
import { talkFor, tallies, myVotes, publicSub, storeReady } from '../../lib/store';
import { verifyGoogle } from '../../lib/auth';
export const prerender = false;
export const GET: APIRoute = async ({ url }) => {
  const target = url.searchParams.get('target') ?? '';
  if (!/^(facts|dictionary)\/[a-z0-9-]{1,80}$/.test(target)) return Response.json({ error: 'bad target' }, { status: 400 });
  if (!storeReady()) return Response.json({ ready: false, talk: [], tallies: {} });
  const items = (url.searchParams.get('items') ?? '').split(',').filter((i) => i && i.length < 140 && i.startsWith(target)).slice(0, 40);
  const [talk, t] = await Promise.all([talkFor(target), tallies([target, ...items])]);
  return Response.json({ ready: true, talk: talk.map(publicSub), tallies: t }, { headers: { 'cache-control': 'public, s-maxage=30, stale-while-revalidate=300' } });
};
/** POST with credential → also returns the caller's own votes (not cached). */
export const POST: APIRoute = async ({ request }) => {
  const b = await request.json().catch(() => ({}));
  const who = await verifyGoogle(b.credential);
  if (!who || !storeReady() || !Array.isArray(b.items)) return Response.json({ mine: {} });
  return Response.json({ mine: await myVotes(b.items.filter((i: unknown) => typeof i === 'string').slice(0, 40), who.contributor) });
};
