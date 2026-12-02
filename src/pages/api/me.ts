/** The signed-in person's own profile, roles, contributions and nominations. Never returns email or phone. */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { verifyGoogle } from '../../lib/auth';
import { rateLimited, storeReady } from '../../lib/store';
import { myOverview } from '../../lib/nominations';

export const prerender = false;

const Body = z.object({ credential: z.string().min(100).max(4096) });
const json = (status: number, data: unknown) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (!storeReady()) return json(503, { error: 'Profiles are not configured on this deployment yet.' });
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: 'Please sign in again.' });
  const who = await verifyGoogle(parsed.data.credential);
  if (!who) return json(401, { error: 'Google sign-in expired or invalid. Please sign in again.' });
  if (await rateLimited(`me:${who.contributor}`, 120)) return json(429, { error: 'Too many requests. Please wait a few minutes.' });
  return json(200, await myOverview(who));
};
