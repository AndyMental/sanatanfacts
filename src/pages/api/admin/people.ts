/**
 * People and roles.
 *  op=list          moderators/admins: everyone holding a role (incl. staff), with roles and public profile; blocked list for the super admin
 *  op=revoke        super admin: remove one role from one person (logged)
 *  op=grant-staff   super admin: make a signed-up person an administrator or data steward, found by their sign-in email.
 *                   The email is only used for the lookup: it is not stored in Redis, logged or returned.
 *  op=block/unblock super admin: block a person (signed out everywhere, cannot sign in or contribute)
 *  op=purge         super admin or data steward: delete everything about a person
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, mgetJson, revokeCmds, auditCmds, names, allSubs } from '../../../lib/admin';
import { redis } from '../../../lib/store';
import { ensureContributor } from '../../../lib/better-auth';
import { userByEmail, endSessions, purgePeople, usersFor } from '../../../lib/people';
import { ROLES, STAFF, PLATFORM_ADMIN, isAdminEmail, type Profile } from '../../../lib/roles';
export const prerender = false;
const Contributor = z.string().regex(/^[a-z]_[0-9a-z]{4,16}$/);
const Note = z.string().trim().min(3).max(500);
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('list') }),
  z.object({ credential: Cred, op: z.literal('revoke'), contributor: Contributor, role: z.enum([...ROLES, ...STAFF, 'coordinator']), note: Note }),
  z.object({ credential: Cred, op: z.literal('grant-staff'), email: z.string().trim().toLowerCase().email().max(200), role: z.enum(STAFF).default(PLATFORM_ADMIN), note: Note }),
  // legacy name used by older desk builds
  z.object({ credential: Cred, op: z.literal('grant-platform-admin'), email: z.string().trim().toLowerCase().email().max(200), note: Note }),
  z.object({ credential: Cred, op: z.literal('block'), contributor: Contributor, note: Note }),
  z.object({ credential: Cred, op: z.literal('unblock'), contributor: Contributor, note: Note }),
  z.object({ credential: Cred, op: z.literal('purge'), contributor: Contributor, note: Note }),
]);
const HELD = [...ROLES, ...STAFF, 'coordinator'] as const;
const STAFF_LABEL: Record<string, string> = { 'platform-admin': 'an administrator', 'data-steward': 'a data steward' };

export const POST: APIRoute = async ({ request }) => {
  const raw = await request.clone().json().catch(() => ({}));
  const need = raw?.op === 'purge' ? 'purge' : raw?.op === 'list' ? 'manage' : 'admin';
  const g = await guard(request, Body, need);
  if ('error' in g) return g.error;
  const { a, body } = g;

  if (body.op === 'revoke') {
    await redis(...(await revokeCmds(body.contributor, body.role)), ...auditCmds(a, 'role.revoke', `${body.role}:${body.contributor}`, body.note));
    return json(200, { revoked: body.role, contributor: body.contributor });
  }

  if (body.op === 'grant-staff' || body.op === 'grant-platform-admin') {
    const role = body.op === 'grant-staff' ? body.role : PLATFORM_ADMIN;
    const u = await userByEmail(body.email);
    const c = u?.emailVerified ? await ensureContributor(u.id, u.email) : '';
    if (!u || !c) return json(404, { error: 'No one has signed in to Sanatan Facts with that email yet. Ask them to sign in once (My profile), then try again.' });
    await redis(
      ['SADD', `roles:${c}`, role], ['SADD', `role:${role}`, c],
      ['HSETNX', `user:${c}`, 'name', (u.name || 'Seeker').slice(0, 80)], ['HSETNX', `user:${c}`, 'avatar', u.image ?? ''],
      ...auditCmds(a, 'role.grant', `${role}:${c}`, body.note),
    );
    return json(200, { granted: role, contributor: c, name: u.name, as: STAFF_LABEL[role] });
  }

  if (body.op === 'block' || body.op === 'unblock') {
    if (body.contributor === a.who.contributor) return json(400, { error: 'You cannot block yourself.' });
    if (body.op === 'block' && (await usersFor(body.contributor)).some((u) => isAdminEmail(u.email))) return json(400, { error: 'The super admin cannot be blocked.' });
    if (body.op === 'block') {
      await redis(['SADD', 'blocked', body.contributor], ...auditCmds(a, 'person.block', `person:${body.contributor}`, body.note));
      await endSessions(body.contributor);
    } else await redis(['SREM', 'blocked', body.contributor], ...auditCmds(a, 'person.unblock', `person:${body.contributor}`, body.note));
    return json(200, { [body.op === 'block' ? 'blocked' : 'unblocked']: body.contributor });
  }

  if (body.op === 'purge') {
    if (body.contributor === a.who.contributor) return json(400, { error: 'You cannot purge yourself.' });
    if ((await usersFor(body.contributor)).some((u) => isAdminEmail(u.email))) return json(400, { error: 'The super admin cannot be purged.' });
    const r = await purgePeople([body.contributor], allSubs);
    await redis(['SREM', 'blocked', body.contributor], ...auditCmds(a, 'person.purge', `person:${body.contributor}`, `${body.note} (${r.submissions} submission(s) removed)`));
    return json(200, r);
  }

  const members = await redis<string[]>(...HELD.map((r) => ['SMEMBERS', `role:${r}`]), ['SMEMBERS', 'blocked']);
  const byPerson = new Map<string, Set<string>>();
  HELD.forEach((r, i) => (members[i] ?? []).forEach((c) => (byPerson.get(c) ?? byPerson.set(c, new Set()).get(c)!).add(r === 'coordinator' ? 'moderator' : r)));
  const blocked = members[HELD.length] ?? [];
  const ids = [...byPerson.keys()];
  const [profiles, nm, counts] = await Promise.all([
    mgetJson<Profile>(ids.map((c) => `profile:${c}`)), names([...ids, ...blocked]),
    ids.length ? redis<(string | null)[]>(...ids.map((c) => ['HMGET', `user:${c}`, 'submitted', 'accepted', 'points'])) : Promise.resolve([]),
  ]);
  return json(200, {
    isAdmin: a.isAdmin, canPurge: a.canPurge,
    people: ids.map((c, i) => ({
      contributor: c, name: nm[c]?.name ?? c, avatar: nm[c]?.avatar ?? '', roles: [...byPerson.get(c)!],
      languages: profiles[i]?.languages ?? [], joined: profiles[i]?.joined ?? null,
      submitted: Number(counts[i]?.[0] ?? 0), accepted: Number(counts[i]?.[1] ?? 0), points: Number(counts[i]?.[2] ?? 0),
    })).sort((x, y) => x.name.localeCompare(y.name)),
    blocked: a.canBlock ? blocked.map((c) => ({ contributor: c, name: nm[c]?.name ?? c })) : [],
  });
};
