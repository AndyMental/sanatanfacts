/**
 * People-level actions: direct invites, blocking, purging, and the email behind a contributor id.
 * Server-only. Emails live in Postgres (Better Auth) and, for nominees, in email:{c}; never in public data.
 */
import { createHash } from 'node:crypto';
import { redis, contributorId, bump } from './store';
import { db } from './better-auth';
import type { Who } from './auth';
import type { Invite, Role } from './roles';
import { del } from '@vercel/blob';
import { unsubscribeEmail } from './newsletter';

type PurgeSub = { id: string; contributor: string; target: string; files?: { path: string }[]; appeal?: { files?: { path: string }[] } };

export const inviteKey = (email: string) => `invite:${createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32)}`;

/** Grant the roles of a pending direct invite the first time that email signs in. */
export async function claimInvite(who: Who) {
  if (!who.email) return null;
  const k = inviteKey(who.email);
  const [raw] = await redis<string | null>(['GET', k]);
  if (!raw) return null;
  const inv = JSON.parse(raw) as Invite;
  const roles = inv.roles;
  const [p] = await redis<string | null>(['GET', `profile:${who.contributor}`]);
  const prof = p ? JSON.parse(p) : { contributor: who.contributor, name: who.name, avatar: who.avatar, roles: [], joined: new Date().toISOString() };
  prof.roles = [...new Set([...(prof.roles ?? []), ...roles])];
  await redis(
    ['DEL', k], ['SET', `profile:${who.contributor}`, JSON.stringify(prof)],
    ...(roles.length ? [['SADD', `roles:${who.contributor}`, ...roles]] : []),
    ...roles.map((r: Role) => ['SADD', `role:${r}`, who.contributor]), ...roles.map((r: Role) => bump(`new_${r}`)),
    ['LPUSH', 'audit', JSON.stringify({ ts: new Date().toISOString(), actor: who.contributor, action: 'invite.claimed', subject: `roles:${roles.join(',')}`, note: `invited by ${inv.by}` })],
  );
  return roles;
}

export async function isBlocked(contributor: string) {
  const [n] = await redis<number>(['SISMEMBER', 'blocked', contributor]);
  return n === 1;
}

/** Postgres users behind a contributor id (usually one). */
export async function usersFor(contributor: string) {
  return (await db().query<{ id: string; email: string; name: string }>('SELECT "id", "email", "name" FROM "user" WHERE "contributor" = $1', [contributor])).rows;
}
export async function emailFor(contributor: string): Promise<string | null> {
  const [u] = await usersFor(contributor).catch(() => []);
  if (u?.email) return u.email;
  const [e] = await redis<string | null>(['GET', `email:${contributor}`]);
  return e ?? null;
}
export async function userByEmail(email: string) {
  return (await db().query<{ id: string; email: string; name: string; image: string | null; emailVerified: boolean; contributor: string | null }>(
    'SELECT "id", "email", "name", "image", "emailVerified", "contributor" FROM "user" WHERE lower("email") = $1 LIMIT 1', [email.trim().toLowerCase()])).rows[0] ?? null;
}

/** Sign a person out everywhere (used when blocking). */
export async function endSessions(contributor: string) {
  const ids = (await usersFor(contributor)).map((u) => u.id);
  if (ids.length) await db().query('DELETE FROM "session" WHERE "userId" = ANY($1)', [ids]);
}

/**
 * Remove everything a person created or that identifies them: submissions (and their places in queues and
 * threads), nominations, roles, profile, private email, counts, deletion request, and their sign-in rows.
 * Audit lines keep only the pseudonymous id. Returns counts.
 */
export async function purgePeople(contributors: string[], scanSubs: () => Promise<PurgeSub[]>) {
  const ids = new Set(contributors);
  if (!ids.size) return { people: 0, submissions: 0 };
  const cmds: (string | number)[][] = [];
  const subs = (await scanSubs()).filter((s) => ids.has(s.contributor));
  const files = subs.flatMap((s) => [...(s.files ?? []), ...(s.appeal?.files ?? [])].map((f) => f.path));
  for (const s of subs) cmds.push(['DEL', `sub:${s.id}`, `votes:sub/${s.id}`, `tally:sub/${s.id}`, `dupsOf:${s.id}`, `reported:${s.id}`], ['LREM', 'queue:pending', 0, s.id], ['LREM', `talk:${s.target}`, 0, s.id], ['LREM', 'recent', 0, s.id], ['ZREM', 'decided', s.id], ['ZREM', 'apply:queue', s.id], ['ZREM', 'spam:queue', s.id]);
  for (const f of files) cmds.push(['DEL', `filesub:${f}`]);
  // reports about their posts go with the posts
  const subIds = new Set(subs.map((s) => s.id));
  const [openReports] = await redis<string[]>(['ZRANGE', 'reports:open', 0, -1]);
  if (openReports?.length && subIds.size) {
    const recs = await redis<string | null>(...openReports.map((id) => ['GET', `report:${id}`]));
    openReports.forEach((id, i) => { const r = recs[i] ? JSON.parse(recs[i] as string) : null; if (r && subIds.has(r.sub)) cmds.push(['DEL', `report:${id}`], ['ZREM', 'reports:open', id]); });
  }
  const emails = await redis<string | null>(...[...ids].map((c) => ['GET', `email:${c}`]));
  const per = await redis<string[]>(...[...ids].flatMap((c) => [['SMEMBERS', `noms:by:${c}`], ['SMEMBERS', `roles:${c}`]]));
  [...ids].forEach((c, i) => {
    for (const n of per[2 * i] ?? []) cmds.push(['DEL', `nom:${n}`], ['ZREM', 'noms:pending', n], ['ZREM', 'noms:all', n]);
    for (const r of per[2 * i + 1] ?? []) cmds.push(['SREM', `role:${r}`, c]);
    cmds.push(['DEL', `noms:by:${c}`, `roles:${c}`, `profile:${c}`, `email:${c}`, `user:${c}`, `delreq:${c}`, `subs:by:${c}`, `subs:by:${c}:built`, `prefs:${c}`, `digest:${c}`],
      ['ZREM', 'delreqs', c], ['ZREM', 'leaderboard', c], ['SREM', 'digest:who', c], ['HDEL', 'pod', c]);
  });
  for (let i = 0; i < cmds.length; i += 200) await redis(...cmds.slice(i, i + 200));
  // uploaded pictures and proof files
  for (let i = 0; i < files.length; i += 100) await del(files.slice(i, i + 100)).catch(() => {});
  const rows = (await db().query<{ id: string; email: string }>('SELECT "id", "email" FROM "user" WHERE "contributor" = ANY($1)', [[...ids]])).rows;
  const users = rows.map((u) => u.id);
  // newsletter subscription (stored by address hash)
  for (const e of new Set([...rows.map((u) => u.email), ...emails.filter(Boolean) as string[]])) await unsubscribeEmail(e).catch(() => {});
  if (users.length) {
    await db().query('DELETE FROM "session" WHERE "userId" = ANY($1)', [users]);
    await db().query('DELETE FROM "account" WHERE "userId" = ANY($1)', [users]);
    await db().query('DELETE FROM "user" WHERE "id" = ANY($1)', [users]);
  }
  return { people: ids.size, submissions: subs.length };
}

export { contributorId };
