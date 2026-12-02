/** Who am I in the admin area? Returns the caller's access level (no private data). */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json } from '../../../lib/admin';
export const prerender = false;
const Body = z.object({ credential: Cred });
export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body);
  if ('error' in g) return g.error;
  const { a } = g;
  return json(200, { contributor: a.who.contributor, name: a.who.name, avatar: a.who.avatar, isAdmin: a.isAdmin, isPlatformAdmin: a.isPlatformAdmin, canGrantCoordinator: a.canGrantCoordinator, isCoordinator: a.isCoordinator, isReviewer: a.isReviewer, canManage: a.canManage, roles: a.roles });
};
