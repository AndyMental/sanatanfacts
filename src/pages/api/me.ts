/** The signed-in person's own profile, roles, contributions and nominations. Never returns email or phone. */
import type { APIRoute } from 'astro';
import { whoFrom } from '../../lib/auth';
import { rateLimited, storeReady } from '../../lib/store';
import { myOverview } from '../../lib/nominations';
import { claimInvite } from '../../lib/people';

export const prerender = false;

const json = (status: number, data: unknown) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (!storeReady()) return json(503, { error: 'Profiles are not configured on this deployment yet.' });
  const who = await whoFrom(request);
  if (!who) return json(401, { error: 'Your sign-in has expired. Please sign in again.' });
  if (await rateLimited(`me:${who.contributor}`, 120)) return json(429, { error: 'Too many requests. Please wait a few minutes.' });
  await claimInvite(who).catch(() => {});
  return json(200, await myOverview(who));
};
