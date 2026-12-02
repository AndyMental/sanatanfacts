/**
 * People and roles.
 *  op=list                  managers: everyone holding a role (incl. platform admins), with their roles and public profile.
 *  op=revoke                super admin: remove one role from one person (logged).
 *  op=grant-platform-admin  super admin: make a signed-up person a platform admin, found by their sign-in email.
 *                           The email is only used for the lookup: it is not stored in Redis, logged or returned.
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, mgetJson, revokeCmds, auditCmds, names } from '../../../lib/admin';
import { redis } from '../../../lib/store';
import { db, ensureContributor } from '../../../lib/better-auth';
import { ROLES, PLATFORM_ADMIN, type Profile } from '../../../lib/roles';
export const prerender = false;
const Contributor = z.string().regex(/^[a-z]_[0-9a-z]{4,16}$/);
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('list') }),
  z.object({ credential: Cred, op: z.literal('revoke'), contributor: Contributor, role: z.enum([...ROLES, PLATFORM_ADMIN]), note: z.string().trim().min(3).max(500) }),
  z.object({ credential: Cred, op: z.literal('grant-platform-admin'), email: z.string().trim().toLowerCase().email().max(200), note: z.string().trim().min(3).max(500) }),
]);
const HELD = [...ROLES, PLATFORM_ADMIN] as const;

export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body, 'manage');
  if ('error' in g) return g.error;
  const { a, body } = g;

  if (body.op === 'revoke') {
    if (!a.isAdmin) return json(403, { error: 'Only the super admin can revoke roles.' });
    await redis(...(await revokeCmds(body.contributor, body.role)), ...auditCmds(a, 'role.revoke', `${body.role}:${body.contributor}`, body.note));
    return json(200, { revoked: body.role, contributor: body.contributor });
  }

  if (body.op === 'grant-platform-admin') {
    if (!a.isAdmin) return json(403, { error: 'Only the super admin can appoint platform admins.' });
    const r = await db().query<{ id: string; email: string; name: string; image: string | null; emailVerified: boolean }>(
      'SELECT "id", "email", "name", "image", "emailVerified" FROM "user" WHERE lower("email") = $1 LIMIT 1', [body.email]);
    const u = r.rows[0];
    const c = u?.emailVerified ? await ensureContributor(u.id, u.email) : '';
    if (!u || !c) return json(404, { error: 'No one has signed in to Sanatan Facts with that email yet. Ask them to sign in once (My profile), then try again.' });
    await redis(
      ['SADD', `roles:${c}`, PLATFORM_ADMIN], ['SADD', `role:${PLATFORM_ADMIN}`, c],
      ['HSETNX', `user:${c}`, 'name', (u.name || 'Seeker').slice(0, 80)], ['HSETNX', `user:${c}`, 'avatar', u.image ?? ''],
      ...auditCmds(a, 'role.grant', `${PLATFORM_ADMIN}:${c}`, body.note),
    );
    return json(200, { granted: PLATFORM_ADMIN, contributor: c, name: u.name });
  }

  const members = await redis<string[]>(...HELD.map((r) => ['SMEMBERS', `role:${r}`]));
  const byPerson = new Map<string, Set<string>>();
  HELD.forEach((r, i) => (members[i] ?? []).forEach((c) => (byPerson.get(c) ?? byPerson.set(c, new Set()).get(c)!).add(r)));
  const ids = [...byPerson.keys()];
  const [profiles, nm, counts] = await Promise.all([
    mgetJson<Profile>(ids.map((c) => `profile:${c}`)), names(ids),
    ids.length ? redis<(string | null)[]>(...ids.map((c) => ['HMGET', `user:${c}`, 'submitted', 'accepted'])) : Promise.resolve([]),
  ]);
  return json(200, {
    isAdmin: a.isAdmin,
    people: ids.map((c, i) => ({
      contributor: c, name: nm[c]?.name ?? c, avatar: nm[c]?.avatar ?? '', roles: [...byPerson.get(c)!],
      languages: profiles[i]?.languages ?? [], joined: profiles[i]?.joined ?? null,
      submitted: Number(counts[i]?.[0] ?? 0), accepted: Number(counts[i]?.[1] ?? 0),
    })).sort((x, y) => x.name.localeCompare(y.name)),
  });
};
