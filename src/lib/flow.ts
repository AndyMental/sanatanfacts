/**
 * The review workflow around a submission: who watches it (moderators, FIFO), reviewer pods
 * (1 moderator per 3 reviewers), the first-in-first-out turn for reviewers, the duplicate check,
 * and notifications (each event by email, or a weekly digest, per the person's choice). Server-only.
 *
 * Keys
 *   subs:by:{c}        LIST own submission ids (newest first)
 *   filesub:{path}     STRING submission id that a file belongs to
 *   modq:i             counter for round-robin (FIFO) moderator assignment
 *   pod                HASH reviewer → moderator
 *   prefs:{c}          HASH mail = each | weekly | none, news = 1 | 0
 *   digest:{c} / digest:who   queued notifications for weekly digests
 *   report:{id} / reports:open / reported:{sub}   abuse reports
 *   stats:{week}       HASH weekly traction counters (submitted, decided, accepted, votes, signups, …)
 */
import { redis, getSubs, withStep, type Submission, type DupHit } from './store';
import { findDups, type DupInput } from './dupes';
import { notify, siteUrl } from './mail';
import { emailFor } from './people';
import { SIGNOFFS_NEEDED } from './roles';

type Cmd = (string | number)[];
/** How many of the oldest open items a reviewer may sign off outside a review session (first in, first out). */
export const TURN_WINDOW = 10;
export const PER_MODERATOR = 3;
export const AGE_ALERT_DAYS = 7;
export const ESCALATE_DAYS = 5;

/* ---------------- moderators and pods ---------------- */
async function joinedOrder(ids: string[]) {
  if (!ids.length) return [];
  const [vals] = await redis<(string | null)[]>(['MGET', ...ids.map((c) => `profile:${c}`)]);
  const joined = (i: number) => { try { return (JSON.parse(vals[i] ?? '{}') as { joined?: string }).joined ?? '9999'; } catch { return '9999'; } };
  return ids.map((c, i) => ({ c, j: joined(i) })).sort((a, b) => a.j.localeCompare(b.j) || a.c.localeCompare(b.c)).map((x) => x.c);
}
export async function moderators() {
  const [a, b] = await redis<string[]>(['SMEMBERS', 'role:moderator'], ['SMEMBERS', 'role:coordinator']);
  const [blocked] = await redis<string[]>(['SMEMBERS', 'blocked']);
  const bl = new Set(blocked ?? []);
  return joinedOrder([...new Set([...(a ?? []), ...(b ?? [])])].filter((c) => !bl.has(c)));
}
export async function reviewers() {
  const [r] = await redis<string[]>(['SMEMBERS', 'role:reviewer']);
  return joinedOrder(r ?? []);
}

/** Next moderator in turn (round-robin over moderators ordered by when they joined), or undefined if none. */
export async function nextModerator(): Promise<string | undefined> {
  const mods = await moderators();
  if (!mods.length) return undefined;
  const [i] = await redis<number>(['INCR', 'modq:i']);
  return mods[(Number(i) - 1) % mods.length];
}

/**
 * Reviewer pods: every moderator leads up to 3 reviewers. Existing pairings are kept; unpaired reviewers
 * join the earliest moderator with room (first in, first out). Returns the pods and how many more moderators are needed.
 */
export async function rebalancePods() {
  const [mods, revs, [raw]] = await Promise.all([moderators(), reviewers(), redis<string[]>(['HGETALL', 'pod'])]);
  const cur = new Map<string, string>(); for (let i = 0; i < (raw ?? []).length; i += 2) cur.set(raw[i], raw[i + 1]);
  const pods = new Map(mods.map((m) => [m, [] as string[]]));
  const unpaired: string[] = [];
  for (const r of revs) { const m = cur.get(r); if (m && pods.has(m) && pods.get(m)!.length < PER_MODERATOR && m !== r) pods.get(m)!.push(r); else unpaired.push(r); }
  const left: string[] = [];
  for (const r of unpaired) { const m = mods.find((x) => x !== r && pods.get(x)!.length < PER_MODERATOR); if (m) pods.get(m)!.push(r); else left.push(r); }
  const cmds: Cmd[] = [['DEL', 'pod']];
  for (const [m, rs] of pods) for (const r of rs) cmds.push(['HSET', 'pod', r, m]);
  await redis(...cmds);
  const need = Math.max(0, Math.ceil(revs.length / PER_MODERATOR) - mods.length);
  return { pods: [...pods].map(([moderator, members]) => ({ moderator, reviewers: members })), unpaired: left, reviewers: revs.length, moderators: mods.length, need };
}

/* ---------------- first in, first out ---------------- */
/** Ids of the oldest open items this reviewer may sign off now (skips own posts, ones they already signed, escalated ones). */
export function inTurn(queue: Submission[], me: string, window = TURN_WINDOW) {
  const open = queue.filter((s) => s.status === 'pending' && !s.hidden && !s.escalated && s.contributor !== me
    && !s.signoffs?.[me] && !(s.pastReviewers ?? []).includes(me));
  return new Set(open.slice(0, window).map((s) => s.id));
}

/* ---------------- duplicates ---------------- */
const asDup = (s: Submission): DupInput => ({ id: s.id, contributor: s.contributor, target: s.target, kind: s.kind, text: s.text, links: s.links, fields: s.fields, submitted: s.submitted });

/** Check one new item against the open queue and recent posts on the same entry; stores the hits on the item. */
export async function checkDuplicates(sub: Submission): Promise<DupHit[]> {
  const [q, talk] = await redis<string[]>(['LRANGE', 'queue:pending', 0, 999], ['LRANGE', `talk:${sub.target}`, 0, 199]);
  const pool = (await getSubs([...new Set([...(q ?? []), ...(sub.target === 'new' ? [] : talk ?? [])])]))
    .filter((s) => s.id !== sub.id && !s.hidden && s.status !== 'withdrawn' && s.status !== 'duplicate');
  const hits = findDups(asDup(sub), pool.map(asDup));
  const [raw] = await redis<string | null>(['GET', `sub:${sub.id}`]);
  if (raw) {
    const cur = JSON.parse(raw) as Submission;
    const next = { ...cur, dups: hits, dupChecked: true };
    await redis(['SET', `sub:${sub.id}`, JSON.stringify(hits.length ? withStep(next, 'system', 'possible-duplicate', hits.map((h) => `${h.id} (${Math.round(h.score * 100)}%: ${h.why.join(', ')})`).join('; ')) : next)]);
  }
  return hits;
}

/* ---------------- notifications ---------------- */
export type MailPref = 'each' | 'weekly' | 'none';
export async function prefsOf(c: string): Promise<{ mail: MailPref; news: boolean }> {
  const [r] = await redis<string[]>(['HGETALL', `prefs:${c}`]);
  const o: Record<string, string> = {}; for (let i = 0; i < (r ?? []).length; i += 2) o[r[i]] = r[i + 1];
  return { mail: (['each', 'weekly', 'none'].includes(o.mail) ? o.mail : 'each') as MailPref, news: o.news === '1' };
}

/** Tell a person about something that happened to their post / nomination / report, honouring their email choice. */
export async function tellPerson(c: string, subject: string, lines: (string | [string, string])[]) {
  const p = await prefsOf(c).catch(() => ({ mail: 'each' as MailPref }));
  if (p.mail === 'none') return;
  if (p.mail === 'weekly') {
    const text = lines.map((l) => (Array.isArray(l) ? `${l[0]}: ${l[1]}` : l)).join(' ');
    await redis(['RPUSH', `digest:${c}`, JSON.stringify({ at: new Date().toISOString(), subject, text: text.slice(0, 600) })], ['LTRIM', `digest:${c}`, -100, -1], ['SADD', 'digest:who', c]);
    return;
  }
  await notify(await emailFor(c), subject, lines);
}

const where = (s: Submission) => (s.target === 'new' ? 'a new suggestion' : s.target.replace(/^(facts|dictionary)\//, ''));
export const myPostsLink = () => `${siteUrl()}/me#posts`;

export const tell = {
  received: (s: Submission) => tellPerson(s.contributor, 'We received your suggestion', [
    `Thank you for your ${s.kind} on ${where(s)}. It is now in the review queue (first in, first out).`,
    `${SIGNOFFS_NEEDED} volunteer reviewers will check it against the sources. You can change or withdraw it until then.`, ['See my submissions', myPostsLink()]]),
  signoff: (s: Submission, n: number) => tellPerson(s.contributor, `A reviewer checked your suggestion (${n} of ${SIGNOFFS_NEEDED})`, [
    `A volunteer reviewer has looked at your ${s.kind} on ${where(s)}. ${n} of ${SIGNOFFS_NEEDED} reviews are done.`, ['See its progress', myPostsLink()]]),
  duplicate: (s: Submission, of: string, note: string) => tellPerson(s.contributor, 'Your suggestion was joined with an earlier one', [
    `Your ${s.kind} on ${where(s)} says the same as an earlier suggestion (${of}), so the two were joined. If it is accepted, you are credited too.`,
    note ? `Reviewer's note: ${note}` : '', ['See my submissions', myPostsLink()]].filter(Boolean) as (string | [string, string])[]),
  hidden: (s: Submission, note: string) => tellPerson(s.contributor, 'Your post was hidden by a moderator', [
    `Your ${s.kind} on ${where(s)} was hidden by a moderator: ${note}`, 'If you think this is a mistake, reply to this email.']),
  appealDone: (s: Submission) => tellPerson(s.contributor, 'Your request for a second look is in', [
    `Thank you. Your ${s.kind} on ${where(s)} is back in the review queue. New reviewers will look at it with the proof you attached.`, ['See its progress', myPostsLink()]]),
};
