/** Live talk thread + vote tallies for one entry. Public, cached briefly at the CDN. */
import type { APIRoute } from 'astro';
import { talkFor, pendingFor, tallies, myVotes, publicSub, storeReady } from '../../lib/store';
import { whoFrom } from '../../lib/auth';
export const prerender = false;
export const GET: APIRoute = async ({ url }) => {
  const target = url.searchParams.get('target') ?? '';
  if (!/^(facts|dictionary)\/[a-z0-9-]{1,80}$/.test(target)) return Response.json({ error: 'bad target' }, { status: 400 });
  if (!storeReady()) return Response.json({ ready: false, talk: [], tallies: {} });
  const items = (url.searchParams.get('items') ?? '').split(',').filter((i) => i && i.length < 140 && i.startsWith(target)).slice(0, 40);
  const [talk, t] = await Promise.all([talkFor(target), tallies([target, ...items])]);
  return Response.json({ ready: true, talk: talk.map(publicSub), tallies: t }, { headers: { 'cache-control': 'public, s-maxage=30, stale-while-revalidate=300' } });
};
/**
 * POST while signed in → the caller's own votes, plus suggestions still waiting for review on this entry
 * (shown to signed-in people only, labelled "awaiting review", so they can vote on them). Not cached.
 */
export const POST: APIRoute = async ({ request }) => {
  const b = await request.json().catch(() => ({}));
  const who = await whoFrom(request);
  if (!who || !storeReady() || !Array.isArray(b.items)) return Response.json({ mine: {}, pending: [] }, { headers: { 'cache-control': 'no-store' } });
  const target = typeof b.target === 'string' && /^(facts|dictionary)\/[a-z0-9-]{1,80}$/.test(b.target) ? b.target : null;
  const pending = target ? await pendingFor(target) : [];
  const subItems = pending.map((s) => `sub/${s.id}`);
  const items = [...b.items.filter((i: unknown) => typeof i === 'string').slice(0, 40), ...subItems];
  const [mine, t] = await Promise.all([myVotes(items, who.contributor), subItems.length ? tallies(subItems) : Promise.resolve({})]);
  return Response.json({
    mine, me: who.contributor,
    pending: pending.map((s) => ({ ...publicSub(s), votes: (t as Record<string, { up: number; down: number }>)[`sub/${s.id}`] ?? { up: 0, down: 0 }, reviews: Object.keys(s.signoffs ?? {}).length })),
  }, { headers: { 'cache-control': 'no-store' } });
};
