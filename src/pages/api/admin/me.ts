/** Who am I in the admin area? Returns the caller's access level (no private data). */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json } from '../../../lib/admin';
import { isDemoEmail } from '../../../lib/demo';
export const prerender = false;
const Body = z.object({ credential: Cred });
export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body);
  if ('error' in g) return g.error;
  const { a } = g;
  const { who, ...perms } = a;
  return json(200, { contributor: who.contributor, name: who.name, avatar: who.avatar, demo: isDemoEmail(who.email), ...perms });
};
