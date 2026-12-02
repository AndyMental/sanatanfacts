/**
 * Redis helpers for self-nominations and the "My profile" view.
 * Keys follow the contract in ./roles. Private fields (email, phone) never leave this module in public views.
 */
import { isDemoEmail } from './demo';
import { randomUUID } from 'node:crypto';
import { redis, getSubs, publicSub } from './store';
import { ROLES, isAdminEmail, type AuditEntry, type Nomination, type Profile, type Role } from './roles';
import type { Who } from './auth';

type Cmd = (string | number)[];

export const audit = (e: Omit<AuditEntry, 'ts'>): Cmd[] => [
  ['LPUSH', 'audit', JSON.stringify({ ts: new Date().toISOString(), ...e } satisfies AuditEntry)],
  ['LTRIM', 'audit', 0, 4999],
];

export async function getNominations(contributor: string): Promise<Nomination[]> {
  const [ids] = await redis<string[]>(['SMEMBERS', `noms:by:${contributor}`]);
  if (!ids?.length) return [];
  const [vals] = await redis<(string | null)[]>(['MGET', ...ids.map((i) => `nom:${i}`)]);
  return vals.filter(Boolean).map((v) => JSON.parse(v!) as Nomination).sort((a, b) => b.submitted.localeCompare(a.submitted));
}

/** Roles the person already has a pending nomination for. */
export const pendingRoles = (noms: Nomination[]) => new Set(noms.filter((n) => n.status === 'pending').flatMap((n) => n.roles));

export type NominationInput = { roles: Role[]; statement: string; languages: string[]; links: string[]; availability: string; phone?: string };

export async function createNomination(who: Who, input: NominationInput) {
  const existing = await getNominations(who.contributor);
  const pending = pendingRoles(existing);
  const dup = input.roles.filter((r) => pending.has(r));
  if (dup.length) return { error: 'duplicate' as const, roles: dup };

  const now = new Date();
  const nom: Nomination = {
    id: randomUUID().slice(0, 8), v: 1, contributor: who.contributor, name: who.name, avatar: who.avatar,
    roles: input.roles, statement: input.statement, languages: input.languages, links: input.links,
    availability: input.availability, ...(input.phone ? { phone: input.phone } : {}),
    submitted: now.toISOString(), status: 'pending',
  };
  // Profile: public fields only, built explicitly (never spread `who`, which carries the private email).
  const [rawProfile] = await redis<string | null>(['GET', `profile:${who.contributor}`]);
  const prev = rawProfile ? (JSON.parse(rawProfile) as Profile) : null;
  const profile: Profile = {
    contributor: who.contributor, name: who.name, avatar: who.avatar,
    languages: input.languages.length ? input.languages : prev?.languages,
    roles: prev?.roles ?? [], joined: prev?.joined ?? now.toISOString(),
    ...(prev?.bio ? { bio: prev.bio } : {}),
  };
  const cmds: Cmd[] = [
    ['SET', `nom:${nom.id}`, JSON.stringify(nom)],
    ['ZADD', 'noms:pending', now.getTime(), nom.id],
    ['ZADD', 'noms:all', now.getTime(), nom.id],
    ['SADD', `noms:by:${who.contributor}`, nom.id],
    ['SET', `profile:${who.contributor}`, JSON.stringify(profile)],
    ['HSET', `user:${who.contributor}`, 'name', who.name, 'avatar', who.avatar],
    ...audit({ actor: who.contributor, action: 'nominate', subject: nom.id, note: input.roles.join(',') }),
  ];
  if (who.email) cmds.push(['SET', `email:${who.contributor}`, who.email]);
  await redis(...cmds);
  return { nomination: nom };
}

/** What a person may see about their own nomination: everything except the private phone. */
export const ownNomination = (n: Nomination) => ({
  id: n.id, roles: n.roles, statement: n.statement, languages: n.languages, links: n.links, availability: n.availability,
  hasPhone: Boolean(n.phone), submitted: n.submitted, status: n.status, granted: n.granted ?? [], decidedAt: n.decidedAt ?? null, note: n.note ?? null,
});

export async function myOverview(who: Who) {
  const [rawProfile, roles, user, talkIds, delreq] = await redis<unknown>(
    ['GET', `profile:${who.contributor}`],
    ['SMEMBERS', `roles:${who.contributor}`],
    ['HGETALL', `user:${who.contributor}`],
    ['LRANGE', 'recent', 0, 199],
    ['GET', `delreq:${who.contributor}`],
  );
  const noms = await getNominations(who.contributor);
  const prof = rawProfile ? (JSON.parse(rawProfile as string) as Profile) : null;
  const u: Record<string, string> = {};
  const arr = (user as string[]) ?? [];
  for (let i = 0; i < arr.length; i += 2) u[arr[i]] = arr[i + 1];
  // Own recent posts: the global `recent` list holds the last 200 submissions; keep the caller's.
  const posts = (await getSubs((talkIds as string[]) ?? [])).filter((s) => s.contributor === who.contributor && !s.hidden).slice(0, 20)
    .map((s) => ({ ...publicSub(s), signoffs: Object.keys(s.signoffs ?? {}).length, applied: s.applied?.state ?? null }));
  const raw = (roles as string[]) ?? [];
  const held = [...new Set(raw.map((r) => (r === 'coordinator' ? 'moderator' : r)))].filter((r): r is Role => (ROLES as readonly string[]).includes(r));
  const staff = raw.filter((r) => r === 'platform-admin' || r === 'data-steward');
  const dr = delreq ? (JSON.parse(delreq as string) as { at: string; status: string; note?: string }) : null;
  return {
    profile: { contributor: who.contributor, name: who.name, avatar: who.avatar, joined: prof?.joined ?? null, languages: prof?.languages ?? [] },
    roles: held, staff, superAdmin: isAdminEmail(who.email), demo: isDemoEmail(who.email),
    contributions: { submitted: Number(u.submitted ?? 0), accepted: Number(u.accepted ?? 0), partial: Number(u.partial ?? 0), points: Number(u.points ?? 0), votes: Number(u.votes ?? 0), posts },
    deletionRequest: dr ? { at: dr.at, status: dr.status, note: dr.note ?? null } : null,
    nominations: noms.map(ownNomination),
  };
}
