/**
 * People and roles.
 *  op=list    managers: everyone holding a role, with their roles and public profile.
 *  op=revoke  admins: remove one role from one person (logged).
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, mgetJson, revokeCmds, auditCmds, names } from '../../../lib/admin';
import { redis } from '../../../lib/store';
import { ROLES, type Profile } from '../../../lib/roles';
export const prerender = false;
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('list') }),
  z.object({ credential: Cred, op: z.literal('revoke'), contributor: z.string().regex(/^[a-z]_[0-9a-z]{4,16}$/), role: z.enum(ROLES), note: z.string().trim().min(3).max(500) }),
]);
export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body, 'manage');
  if ('error' in g) return g.error;
  const { a, body } = g;
  if (body.op === 'revoke') {
    if (!a.isAdmin) return json(403, { error: 'Admins only.' });
    await redis(...(await revokeCmds(body.contributor, body.role)), ...auditCmds(a, 'role.revoke', `${body.role}:${body.contributor}`, body.note));
    return json(200, { revoked: body.role, contributor: body.contributor });
  }
  const members = await redis<string[]>(...ROLES.map((r) => ['SMEMBERS', `role:${r}`]));
  const byPerson = new Map<string, Set<string>>();
  ROLES.forEach((r, i) => (members[i] ?? []).forEach((c) => (byPerson.get(c) ?? byPerson.set(c, new Set()).get(c)!).add(r)));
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
