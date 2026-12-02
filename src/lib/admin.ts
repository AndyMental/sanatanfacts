/**
 * Volunteer desk helpers for /admin and /api/admin/*. Server-only.
 * Builds on the shared contract in ./roles and the Redis model in ./store.
 *
 * Extra keys owned here (in addition to the ones listed in ./roles):
 *   decided         ZSET  submission id → decided epoch ms (for reports)
 *   spam:queue      ZSET  submission id → arrival epoch ms: items the automatic check held as likely spam
 *   spam:senders    SET   contributor ids with confirmed spam (their next posts score higher)
 * Extra fields written onto a Submission JSON (publicSub never exposes them):
 *   decidedAt, decidedBy, drive, signoffs, hidden, hiddenBy, hiddenNote, applied
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { whoFrom, type Who } from './auth';
import { redis, storeReady, withStep, bump, type Submission } from './store';
import { tell } from './flow';
import { claimInvite, usersFor } from './people';
import { checkSpam } from './spam';
import { permissions, isAdminEmail, pointsFor, tally, SIGNOFFS_NEEDED, type AnyRole, type AuditEntry, type Drive, type Nomination, type Permissions, type Profile, type Role, type Signoff, type Vote } from './roles';

export type AdminSub = Submission & { decidedAt?: string; decidedBy?: string; drive?: string };
export type Access = { who: Who } & Omit<Permissions, 'canSeePrivate'> & { canSeePrivate: boolean };

export const json = (status: number, data: unknown) =>
  Response.json(data, { status, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

/**
 * Identify the caller from the Better Auth session cookie.
 * Local development only (astro dev, never in a build): `ADMIN_DEV_LOGIN=1` also accepts a body
 * field `credential: "dev:{email}|{contributor}|{name}"` so routes can be exercised without a browser sign-in.
 */
async function identify(request: Request, credential?: unknown): Promise<Who | null> {
  if (import.meta.env.DEV && process.env.ADMIN_DEV_LOGIN === '1' && typeof credential === 'string' && credential.startsWith('dev:')) {
    const [email, contributor, name] = credential.slice(4).split('|');
    if (email && /^[a-z]_[0-9a-z]{4,16}$/.test(contributor ?? '')) return { email: email.toLowerCase(), contributor, name: name || 'Dev', avatar: '' };
    return null;
  }
  return whoFrom(request);
}

/** Optional: only the local dev login uses it. Real callers are identified by their session cookie. */
export const Cred = z.string().max(4096).optional();

/** Resolve who is calling and what they may do. Returns null for strangers. */
export async function access(request: Request, credential?: unknown): Promise<Access | null> {
  const who = await identify(request, credential);
  if (!who) return null;
  await claimInvite(who).catch(() => {});
  const [held] = await redis<string[]>(['SMEMBERS', `roles:${who.contributor}`]);
  const p = permissions(isAdminEmail(who.email), held ?? []);
  if (!p) return null;
  // keep a display name for staff (admins have no profile) so tables show names, not ids
  await redis(['HSETNX', `user:${who.contributor}`, 'name', who.name], ['HSETNX', `user:${who.contributor}`, 'avatar', who.avatar]);
  return { who, ...p };
}

/** Common route preamble: parse with Zod, check store and caller. */
export type Need = 'any' | 'manage' | 'admin' | 'review' | 'nominate' | 'market' | 'purge';
export async function guard<T extends z.ZodTypeAny>(request: Request, schema: T, need: Need = 'any') {
  if (!storeReady()) return { error: json(503, { error: 'Store not configured' }) } as const;
  const raw = await request.json().catch(() => null);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { error: json(400, { error: 'Invalid request', issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }) } as const;
  const cred = (raw as { credential?: unknown }).credential;
  const a = await access(request, cred).catch(() => undefined);
  if (a === undefined) return { error: json(503, { error: 'The store is not reachable right now. Please try again.' }) } as const;
  if (!a) return { error: json(403, { error: 'Not authorised. Sign in with a volunteer or admin account.' }) } as const;
  const deny: Record<Need, [boolean, string]> = {
    any: [false, ''], manage: [!a.canManage, 'Moderators and administrators only.'], admin: [!a.isAdmin, 'Super admin only.'],
    review: [!a.canReview, 'Reviewers, moderators and administrators only.'], nominate: [!a.canNominate, 'Administrators only.'],
    market: [!a.canMarket, 'Marketeers and administrators only.'], purge: [!a.canPurge, 'Super admin or a data steward only.'],
  };
  if (deny[need][0]) return { error: json(403, { error: deny[need][1] }) } as const;
  return { a, body: parsed.data as z.infer<T> } as const;
}

/* ---------------- audit ---------------- */
export const auditCmds = (a: Access, action: string, subject: string, note?: string): (string | number)[][] => {
  const e: AuditEntry = { ts: new Date().toISOString(), actor: a.who.contributor, action, subject, ...(note ? { note: note.slice(0, 500) } : {}) };
  return [['LPUSH', 'audit', JSON.stringify(e)], ['LTRIM', 'audit', 0, 19999]];
};
export async function readAudit(n = 20000): Promise<AuditEntry[]> {
  const [rows] = await redis<string[]>(['LRANGE', 'audit', 0, n - 1]);
  return (rows ?? []).map((r) => { try { return JSON.parse(r) as AuditEntry; } catch { return null; } }).filter((x): x is AuditEntry => !!x);
}

/* ---------------- generic reads ---------------- */
const chunks = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export async function mgetJson<T>(keys: string[]): Promise<(T | null)[]> {
  const out: (T | null)[] = [];
  for (const c of chunks(keys, 200)) {
    const [vals] = await redis<(string | null)[]>(['MGET', ...c]);
    for (const v of vals) { try { out.push(v ? (JSON.parse(v) as T) : null); } catch { out.push(null); } }
  }
  return out;
}

/** Every key matching a pattern (SCAN; fine for this project's size). */
export async function scanKeys(match: string, cap = 50_000): Promise<string[]> {
  const keys: string[] = []; let cursor = '0';
  do {
    const [res] = await redis<[string, string[]]>(['SCAN', cursor, 'MATCH', match, 'COUNT', 1000]);
    cursor = String(res[0]); keys.push(...res[1]);
  } while (cursor !== '0' && keys.length < cap);
  return [...new Set(keys)];
}

export async function allSubs(): Promise<AdminSub[]> {
  const keys = (await scanKeys('sub:*')).filter((k) => /^sub:[A-Za-z0-9_-]{1,40}$/.test(k));
  return (await mgetJson<AdminSub>(keys)).filter((s): s is AdminSub => !!s && typeof s.id === 'string');
}
export async function subsById(ids: string[]): Promise<AdminSub[]> {
  if (!ids.length) return [];
  return (await mgetJson<AdminSub>(ids.map((i) => `sub:${i}`))).filter((s): s is AdminSub => !!s);
}
export async function pendingIds(): Promise<string[]> {
  const [ids] = await redis<string[]>(['LRANGE', 'queue:pending', 0, -1]);
  return [...new Set(ids ?? [])];
}

export async function allDrives(): Promise<Drive[]> {
  const [ids] = await redis<string[]>(['ZRANGE', 'events', 0, -1]);
  return (await mgetJson<Drive>((ids ?? []).map((i) => `event:${i}`))).filter((d): d is Drive => !!d);
}
export async function getDrive(id: string) { return (await mgetJson<Drive>([`event:${id}`]))[0]; }

export async function allNominations(): Promise<Nomination[]> {
  const [ids] = await redis<string[]>(['ZRANGE', 'noms:all', 0, -1]);
  return (await mgetJson<Nomination>((ids ?? []).map((i) => `nom:${i}`))).filter((n): n is Nomination => !!n);
}

/** Display names for contributor ids: profile first, then the submission user hash. */
export async function names(ids: string[]): Promise<Record<string, { name: string; avatar: string }>> {
  const u = [...new Set(ids.filter(Boolean))];
  if (!u.length) return {};
  const profiles = await mgetJson<Profile>(u.map((c) => `profile:${c}`));
  const hashes = await redis<string[]>(...u.map((c) => ['HMGET', `user:${c}`, 'name', 'avatar']));
  return Object.fromEntries(u.map((c, i) => [c, {
    name: profiles[i]?.name ?? hashes[i]?.[0] ?? c, avatar: profiles[i]?.avatar ?? hashes[i]?.[1] ?? '',
  }]));
}

/** Drives this caller may see: all for managers; invited/coordinated ones for reviewers. */
export async function visibleDrives(a: Access): Promise<Drive[]> {
  const ds = await allDrives();
  return a.canManage ? ds : ds.filter((d) => d.reviewers.includes(a.who.contributor) || d.coordinator === a.who.contributor);
}

const SUB_ID = /^[A-Za-z0-9_-]{1,40}$/;
export const isEntrySlug = (t: string) => /^(facts|dictionary)\/[a-z0-9-]{1,80}$/.test(t);

/** Submission ids a reviewer may see/decide: targets of their drives, plus pending items on targeted entries. */
export async function reviewerSubIds(drives: Drive[]): Promise<Map<string, string>> {
  const out = new Map<string, string>(); // sub id → drive id
  const entries: [string, string][] = [];
  for (const d of drives) for (const t of d.targets) {
    if (isEntrySlug(t)) entries.push([t, d.id]); else if (SUB_ID.test(t)) out.set(t, d.id);
  }
  if (entries.length) {
    const lists = await redis<string[]>(...entries.map(([t]) => ['LRANGE', `talk:${t}`, 0, 199]));
    entries.forEach(([, did], i) => (lists[i] ?? []).forEach((id) => { if (!out.has(id)) out.set(id, did); }));
  }
  return out;
}

/* ---------------- writes ---------------- */
export const DECISIONS = ['accepted', 'partial', 'rejected'] as const;
export type Decision = (typeof DECISIONS)[number];

/** Final decision on submissions (3 sign-offs reached, or the super admin's override): public note, dequeue,
 *  points, the apply queue (accepted / partial changes go to a pull request), audit. */
export async function decideSubs(a: Access, ids: string[], status: Decision, note: string, drive?: string, how: 'override' | 'signoffs' = 'override') {
  const subs = await subsById(ids);
  const now = new Date();
  const cmds: (string | number)[][] = [];
  for (const s of subs) {
    const next: AdminSub = withStep({ ...s, status, note, decidedAt: now.toISOString(), decidedBy: a.who.contributor, escalated: undefined, ...(drive ? { drive } : {}) },
      a.who.contributor, `decided.${status}`, `${how === 'override' ? 'super admin override' : `${SIGNOFFS_NEEDED} reviewer sign-offs`}: ${note}`);
    cmds.push(['SET', `sub:${s.id}`, JSON.stringify(next)], ['LREM', 'queue:pending', 0, s.id], ['ZADD', 'decided', now.getTime(), s.id], bump('decided'), bump(status));
    // people whose duplicate suggestions were joined into this one share the credit (endorse-level points)
    if (status !== 'rejected' && s.status === 'pending') {
      const [dupIds] = await redis<string[]>(['SMEMBERS', `dupsOf:${s.id}`]);
      for (const d of await subsById(dupIds ?? [])) {
        const dp = pointsFor('endorse', 'accepted');
        cmds.push(['HINCRBY', `user:${d.contributor}`, 'points', dp], ['ZINCRBY', 'leaderboard', dp, d.contributor]);
      }
    }
    if (s.status !== status) {
      cmds.push(['HINCRBY', `user:${s.contributor}`, status, 1]);
      if (s.status !== 'pending') cmds.push(['HINCRBY', `user:${s.contributor}`, s.status, -1]);
      const dp = pointsFor(s.kind, status) - (s.status === 'pending' ? 0 : pointsFor(s.kind, s.status));
      if (dp) cmds.push(['HINCRBY', `user:${s.contributor}`, 'points', dp], ['ZINCRBY', 'leaderboard', dp, s.contributor]);
    }
    if (status !== 'rejected' && s.kind !== 'endorse') cmds.push(['ZADD', 'apply:queue', now.getTime(), s.id]); else cmds.push(['ZREM', 'apply:queue', s.id]);
    cmds.push(...auditCmds(a, `submission.${status}`, `sub:${s.id}`, `${how === 'override' ? 'super admin override' : '3 sign-offs'}: ${note}`));
  }
  if (cmds.length) await redis(...cmds);
  return subs.map((s) => s.id);
}

/** A reviewer's sign-off. Decides the submission when enough reviewers agree. */
export async function signOff(a: Access, ids: string[], v: Vote, note: string, drive?: string) {
  // reviewers never sign off their own submissions
  const subs = (await subsById(ids)).filter((s) => s.status === 'pending' && !s.hidden && s.contributor !== a.who.contributor && !(s.pastReviewers ?? []).includes(a.who.contributor));
  const at = new Date().toISOString();
  const decided: { id: string; status: Decision }[] = [];
  for (const s of subs) {
    const signoffs: Record<string, Signoff> = { ...(s.signoffs ?? {}), [a.who.contributor]: { v, note, at, ...(drive ? { drive } : {}) } };
    const next = withStep({ ...s, signoffs }, a.who.contributor, `signoff.${v}`, note);
    await redis(['SET', `sub:${s.id}`, JSON.stringify(next)], bump('signoffs'), ...auditCmds(a, `signoff.${v}`, `sub:${s.id}`, note));
    const out = tally(signoffs);
    if (!out) await tell.signoff(s, Object.keys(signoffs).length).catch(() => {});
    if (out) {
      const want = out === 'rejected' ? 'reject' : out === 'partial' ? ['approve', 'partial'] : 'approve';
      const notes = Object.values(signoffs).filter((x) => (Array.isArray(want) ? want.includes(x.v) : x.v === want)).map((x) => x.note).filter(Boolean);
      await decideSubs(a, [s.id], out, [...new Set(notes)].join(' · ').slice(0, 1000), drive, 'signoffs');
      decided.push({ id: s.id, status: out });
    }
  }
  return { signed: subs.map((s) => s.id), decided };
}

/** Hide (spam, abuse) or unhide submissions. Hidden items never show publicly and leave the review queue. */
export async function hideSubs(a: Access, ids: string[], hidden: boolean, note: string) {
  const subs = await subsById(ids);
  const cmds: (string | number)[][] = [];
  for (const s of subs) {
    cmds.push(['SET', `sub:${s.id}`, JSON.stringify(withStep({ ...s, hidden, hiddenBy: a.who.contributor, hiddenNote: note }, a.who.contributor, hidden ? 'hidden' : 'unhidden', note))]);
    if (hidden && !s.hidden) await tell.hidden(s, note).catch(() => {});
    if (hidden) cmds.push(['LREM', 'queue:pending', 0, s.id]);
    else if (s.status === 'pending') cmds.push(['LREM', 'queue:pending', 0, s.id], ['RPUSH', 'queue:pending', s.id]);
    cmds.push(...auditCmds(a, hidden ? 'submission.hide' : 'submission.unhide', `sub:${s.id}`, note));
  }
  if (cmds.length) await redis(...cmds);
  return subs.map((s) => s.id);
}

export async function spamIds(): Promise<string[]> {
  const [ids] = await redis<string[]>(['ZRANGE', 'spam:queue', 0, -1]);
  return ids ?? [];
}

/** Put a released item back into the first-in-first-out queue at its arrival time (not at the end). */
async function requeueCmds(s: AdminSub): Promise<(string | number)[][]> {
  const queue = await subsById(await pendingIds());
  const after = queue.find((q) => q.submitted > s.submitted);
  return [['LREM', 'queue:pending', 0, s.id], after ? ['LINSERT', 'queue:pending', 'BEFORE', after.id, s.id] : ['RPUSH', 'queue:pending', s.id]];
}

/**
 * Likely spam, decided by a moderator, administrator or the super admin.
 *  confirm: not accepted with the note "Spam", out of every queue, sender remembered in `spam:senders` and blocked
 *           (never the super admin or anyone holding a role; no email to the sender).
 *  release: not spam: unhidden and put back into the queue at its arrival time, in the Discussion as awaiting review.
 */
export async function judgeSpam(a: Access, ids: string[], action: 'confirm' | 'release', note: string) {
  const subs = (await subsById(ids)).filter((s) => s.status === 'pending');
  const cmds: (string | number)[][] = [];
  const blocked: string[] = [];
  const now = new Date().toISOString();
  for (const s of subs) {
    const spam = s.spam ? { ...s.spam, by: a.who.contributor, released: action === 'release' } : undefined;
    if (action === 'confirm') {
      const next = withStep({ ...s, spam, status: 'rejected' as const, note: 'Spam', hidden: true, hiddenBy: a.who.contributor, hiddenNote: `Spam: ${note}`, decidedAt: now, decidedBy: a.who.contributor }, a.who.contributor, 'spam-confirmed', note);
      cmds.push(['SET', `sub:${s.id}`, JSON.stringify(next)], ['ZREM', 'spam:queue', s.id], ['LREM', 'queue:pending', 0, s.id], ['SADD', 'spam:senders', s.contributor], bump('spam'),
        ...auditCmds(a, 'submission.spam-confirm', `sub:${s.id}`, note));
      if (!blocked.includes(s.contributor)) {
        const [roles] = await redis<number>(['SCARD', `roles:${s.contributor}`]);
        const admin = (await usersFor(s.contributor).catch(() => [])).some((u) => isAdminEmail(u.email));
        if (!roles && !admin) { blocked.push(s.contributor); cmds.push(['SADD', 'blocked', s.contributor], ...auditCmds(a, 'person.block', `person:${s.contributor}`, `spam: ${note}`)); }
      }
    } else {
      const next = withStep({ ...s, spam, hidden: false, hiddenBy: undefined, hiddenNote: undefined }, a.who.contributor, 'spam-released', note);
      cmds.push(['SET', `sub:${s.id}`, JSON.stringify(next)], ['ZREM', 'spam:queue', s.id], ...(await requeueCmds(s)),
        ['LREM', `talk:${s.target}`, 0, s.id], ['LPUSH', `talk:${s.target}`, s.id], ['LREM', 'recent', 0, s.id], ['LPUSH', 'recent', s.id],
        ...auditCmds(a, 'submission.spam-release', `sub:${s.id}`, note));
    }
  }
  if (cmds.length) await redis(...cmds);
  return { done: subs.map((s) => s.id), blocked };
}

/** Run the spam check again on items waiting for review (e.g. ones that arrived before the check existed). */
export async function rescanSpam(a: Access, ids: string[]) {
  const subs = (await subsById(ids)).filter((s) => s.status === 'pending' && !s.hidden);
  const out: { id: string; level: string; score: number }[] = [];
  for (const s of subs) {
    const spam = await checkSpam(s);
    const held = spam.level === 'spam';
    const next = withStep({ ...s, spam, ...(held ? { hidden: true, hiddenBy: 'system', hiddenNote: 'Likely spam (automatic check)' } : {}) },
      a.who.contributor, 'spam-check', `${spam.level} (${Math.round(spam.score * 100)}%)${spam.why.length ? `: ${spam.why.join('; ')}` : ''}`);
    await redis(['SET', `sub:${s.id}`, JSON.stringify(next)],
      ...(held ? [['LREM', 'queue:pending', 0, s.id], ['ZADD', 'spam:queue', Date.parse(s.submitted) || Date.now(), s.id], ['LREM', `talk:${s.target}`, 0, s.id], ['LREM', 'recent', 0, s.id]] : []),
      ...auditCmds(a, 'submission.spam-check', `sub:${s.id}`, `${spam.level} ${Math.round(spam.score * 100)}%`));
    out.push({ id: s.id, level: spam.level, score: spam.score });
  }
  return out;
}

/** Join a duplicate into an earlier submission (one reviewer or moderator confirmation is enough), or dismiss the match. */
export async function markDuplicate(a: Access, id: string, of: string | null, note: string) {
  const [s, o] = await subsById(of ? [id, of] : [id]).then((r) => [r.find((x) => x.id === id), of ? r.find((x) => x.id === of) : undefined]);
  if (!s) return { error: 'Submission not found' };
  if (!of) {
    await redis(['SET', `sub:${s.id}`, JSON.stringify(withStep({ ...s, dups: [] }, a.who.contributor, 'not-duplicate', note))], ...auditCmds(a, 'submission.not-duplicate', `sub:${s.id}`, note));
    return { done: s.id };
  }
  if (!o || o.id === s.id) return { error: 'The earlier submission was not found' };
  if (s.status !== 'pending') return { error: 'Only items waiting for review can be joined.' };
  const next = withStep({ ...s, status: 'duplicate' as const, duplicateOf: o.id, note, decidedAt: new Date().toISOString(), decidedBy: a.who.contributor }, a.who.contributor, 'duplicate', `of ${o.id}: ${note}`);
  await redis(['SET', `sub:${s.id}`, JSON.stringify(next)], ['LREM', 'queue:pending', 0, s.id], ['SADD', `dupsOf:${o.id}`, s.id],
    ['SET', `sub:${o.id}`, JSON.stringify(withStep(o, a.who.contributor, 'duplicate-joined', `${s.id} joined into this`))], bump('duplicates'),
    ...auditCmds(a, 'submission.duplicate', `sub:${s.id}`, `of ${o.id}: ${note}`));
  await tell.duplicate(s, o.id, note).catch(() => {});
  return { done: s.id };
}

/** Assign submissions to a drive (adds them to its targets and tags each submission). */
export async function assignSubs(a: Access, ids: string[], driveId: string) {
  const d = await getDrive(driveId);
  if (!d) return null;
  const subs = await subsById(ids);
  const targets = [...new Set([...d.targets, ...subs.map((s) => s.id)])].slice(0, 500);
  const cmds: (string | number)[][] = [['SET', `event:${d.id}`, JSON.stringify({ ...d, targets })]];
  for (const s of subs) cmds.push(['SET', `sub:${s.id}`, JSON.stringify(withStep({ ...s, drive: d.id }, a.who.contributor, 'added-to-session', d.title))]);
  cmds.push(...auditCmds(a, 'drive.assign', `event:${d.id}`, `${subs.length} submission(s): ${subs.map((s) => s.id).join(', ')}`.slice(0, 500)));
  await redis(...cmds);
  return subs.map((s) => s.id);
}

export const newId = () => randomUUID().slice(0, 8);

/** Grant roles to a contributor (sets, profile). */
export async function grantCmds(contributor: string, roles: Role[], fallback: { name: string; avatar: string; languages?: string[] }) {
  const [p] = await mgetJson<Profile>([`profile:${contributor}`]);
  const prof: Profile = p ?? { contributor, name: fallback.name, avatar: fallback.avatar, roles: [], joined: new Date().toISOString() };
  prof.roles = [...new Set([...(prof.roles ?? []), ...roles])];
  if (!prof.languages?.length && fallback.languages?.length) prof.languages = fallback.languages;
  const cmds: (string | number)[][] = [['SET', `profile:${contributor}`, JSON.stringify(prof)]];
  if (roles.length) cmds.push(['SADD', `roles:${contributor}`, ...roles]);
  for (const r of roles) cmds.push(['SADD', `role:${r}`, contributor], bump(`new_${r}`));
  return cmds;
}
export async function revokeCmds(contributor: string, role: AnyRole) {
  const [p] = await mgetJson<Profile>([`profile:${contributor}`]);
  const cmds: (string | number)[][] = [['SREM', `roles:${contributor}`, role], ['SREM', `role:${role}`, contributor]];
  if (p) cmds.push(['SET', `profile:${contributor}`, JSON.stringify({ ...p, roles: (p.roles ?? []).filter((r) => r !== role) })]);
  return cmds;
}

/* ---------------- time helpers for reports ---------------- */
/** Monday (UTC) of the ISO week containing t, as YYYY-MM-DD. */
export const weekOf = (t: string | number | Date) => {
  const d = new Date(t); const day = (d.getUTCDay() + 6) % 7;
  d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
};
export const lastWeeks = (n: number) => {
  const out: string[] = []; const start = new Date(weekOf(Date.now()));
  for (let i = n - 1; i >= 0; i--) { const d = new Date(start); d.setUTCDate(d.getUTCDate() - 7 * i); out.push(d.toISOString().slice(0, 10)); }
  return out;
};
