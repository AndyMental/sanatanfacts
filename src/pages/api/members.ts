/**
 * Public list of validated volunteers for /members: display name, avatar, roles and the month they joined.
 * Roles come from the role:{r} sets (what an admin or coordinator granted), not from the profile copy.
 * Never returns contributor ids, emails, phone numbers, statements or nomination details. CDN-cached ~5 minutes.
 */
import type { APIRoute } from 'astro';
import { redis, storeReady } from '../../lib/store';
import { ROLES, type Profile, type Role } from '../../lib/roles';

export const prerender = false;

export type Member = { name: string; avatar: string; roles: Role[]; joined: string | null }; // joined: YYYY-MM
export type MembersBody = { members: Member[]; updated: string };

const CACHE = 'public, s-maxage=300, stale-while-revalidate=600';
const MAX = 2000;
const fail = () => Response.json({ error: 'unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } });

export const GET: APIRoute = async () => {
  if (!storeReady()) return fail();
  try {
    const sets = await redis<string[]>(...ROLES.map((r) => ['SRANDMEMBER', `role:${r}`, MAX]));
    const held = new Map<string, Role[]>();
    ROLES.forEach((r, i) => { for (const id of sets[i] ?? []) held.set(id, [...(held.get(id) ?? []), r]); });
    const ids = [...held.keys()];
    const members: Member[] = [];
    if (ids.length) {
      const [vals] = await redis<(string | null)[]>(['MGET', ...ids.map((id) => `profile:${id}`)]);
      ids.forEach((id, i) => {
        const raw = vals[i];
        if (!raw) return; // no public profile yet: leave them out rather than show an id
        const p = JSON.parse(raw) as Profile;
        const name = String(p.name ?? '').trim().slice(0, 80);
        if (!name) return;
        const avatar = typeof p.avatar === 'string' && p.avatar.startsWith('https://') ? p.avatar : '';
        members.push({ name, avatar, roles: held.get(id)!, joined: p.joined ? String(p.joined).slice(0, 7) : null });
      });
    }
    members.sort((a, b) => (a.joined ?? '9999').localeCompare(b.joined ?? '9999') || a.name.localeCompare(b.name));
    const body: MembersBody = { members, updated: new Date().toISOString() };
    return Response.json(body, { headers: { 'cache-control': CACHE } });
  } catch (e) {
    console.error('members failed', (e as Error).message);
    return fail();
  }
};
