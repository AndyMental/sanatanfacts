/**
 * Tiny Upstash Redis (REST) client + the submission/vote model.
 * One free Redis holds: the review queue (decided at review drives), per-entry talk threads, and votes.
 * Env (injected by the Vercel Marketplace Upstash integration):
 *   KV_REST_API_URL / KV_REST_API_TOKEN  (or UPSTASH_REDIS_REST_URL / _TOKEN)
 */
import { createHash, randomUUID } from 'node:crypto';
import { checkSpam, type SpamVerdict } from './spam';

const URL_ = () => process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = () => process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
export const storeReady = () => Boolean(URL_() && TOKEN());

type Cmd = (string | number)[];
export async function redis<T = unknown>(...cmds: Cmd[]): Promise<T[]> {
  const r = await fetch(`${URL_()}/pipeline`, {
    method: 'POST', headers: { authorization: `Bearer ${TOKEN()}`, 'content-type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error(`redis ${r.status}`);
  const out = (await r.json()) as { result?: T; error?: string }[];
  return out.map((x) => { if (x.error) throw new Error(x.error); return x.result as T; });
}

export type SubStatus = 'pending' | 'accepted' | 'partial' | 'rejected' | 'withdrawn' | 'duplicate';
export type FileRef = { path: string; name: string; type: string; size: number };
export type DupHit = { id: string; score: number; why: string[] };
export type HistoryStep = { at: string; by: string; action: string; note?: string };

/** Append a step to an item's history (kept to the last 100 steps). */
export const withStep = <T extends { history?: HistoryStep[] }>(s: T, by: string, action: string, note?: string): T =>
  ({ ...s, history: [...(s.history ?? []), { at: new Date().toISOString(), by, action, ...(note ? { note: note.slice(0, 500) } : {}) }].slice(-100) });

export const KINDS = ['correction', 'insight', 'source', 'endorse', 'new-fact', 'new-term', 'sighting'] as const;
export type Kind = (typeof KINDS)[number];
export type Channel = 'web' | 'email' | 'whatsapp';

export type Submission = {
  id: string; v: 1; channel: Channel; contributor: string; name: string; avatar: string;
  target: string; kind: Kind; text: string; links: string[]; fields: Record<string, string>;
  submitted: string; status: SubStatus; note?: string;
  /** images / proof attached by the contributor (private Blob store, served by /api/file) */
  files?: FileRef[];
  /** moderator who watches this item (assigned first-in-first-out when it arrives) */
  moderator?: string;
  /** possible duplicates found by the duplicate check, and the item this one was merged into */
  dups?: DupHit[]; dupChecked?: boolean; duplicateOf?: string;
  /** a second look asked for after "not accepted": once per post, with proof attached */
  appeal?: { at: string; text: string; files: FileRef[]; round: number };
  /** reviewers who decided an earlier round (they do not sign off the appeal round) */
  pastReviewers?: string[];
  /** stuck items handed to the super admin */
  escalated?: { at: string; reason: string };
  agedAlerted?: boolean;
  /** every step this item went through, oldest first (traceability) */
  history?: HistoryStep[];
  /** review workflow (desk only; never public): reviewer sign-offs, moderation, and applying to the content */
  signoffs?: Record<string, { v: 'approve' | 'partial' | 'reject'; note: string; at: string; drive?: string }>;
  hidden?: boolean; hiddenBy?: string; hiddenNote?: string;
  applied?: { state: 'pr' | 'applied'; pr?: string; at: string };
  /** automatic spam check on arrival (desk only); level 'spam' items wait in `spam:queue`, outside the review queue */
  spam?: SpamVerdict;
};

/** Stable public id from a private identifier (Google sub, email, phone). Never reversible. */
export const contributorId = (prefix: 'g' | 'e' | 'w', secret: string) =>
  `${prefix}_` + createHash('sha256').update(`sanatanfacts:${prefix}:${secret.toLowerCase().trim()}`).digest('hex').slice(0, 12);

/** Per-contributor rate limit using Redis (works across instances). */
export async function rateLimited(contributor: string, limit = 15, windowSec = 3600) {
  const key = `rl:${contributor}:${Math.floor(Date.now() / 1000 / windowSec)}`;
  const [n] = await redis<number>(['INCR', key], ['EXPIRE', key, windowSec]);
  return n > limit;
}

export async function addSubmission(s: Omit<Submission, 'id' | 'v' | 'submitted' | 'status'>) {
  const base: Submission = { ...s, id: randomUUID().slice(0, 8), v: 1, submitted: new Date().toISOString(), status: 'pending' };
  const spam = await checkSpam(s);
  const isSpam = spam.level === 'spam';
  let sub = withStep(base, s.contributor, 'submitted', `by ${s.channel}`);
  sub = withStep({ ...sub, spam, ...(isSpam ? { hidden: true, hiddenBy: 'system', hiddenNote: 'Likely spam (automatic check)' } : {}) },
    'system', 'spam-check', `${spam.level} (${Math.round(spam.score * 100)}%)${spam.why.length ? `: ${spam.why.join('; ')}` : ''}`);
  await redis(
    ['SET', `sub:${sub.id}`, JSON.stringify(sub)],
    // likely spam waits in its own lane: out of the first-in-first-out queue, the Discussion and the recent list
    isSpam ? ['ZADD', 'spam:queue', Date.now(), sub.id] : ['RPUSH', 'queue:pending', sub.id],
    ['LPUSH', `subs:by:${sub.contributor}`, sub.id],
    ...(sub.files ?? []).map((f) => ['SET', `filesub:${f.path}`, sub.id] as Cmd),
    ['HINCRBY', `stats:${weekKey()}`, isSpam ? 'spamHeld' : 'submitted', 1],
    ['LPUSH', 'audit', JSON.stringify({ ts: sub.submitted, actor: sub.contributor, action: isSpam ? 'submission.spam-held' : 'submission.new', subject: `sub:${sub.id}`, note: `${sub.kind} on ${sub.target} (${sub.channel}); spam ${spam.level} ${Math.round(spam.score * 100)}%` })],
    ...(isSpam ? [] : [
      ['LPUSH', `talk:${sub.target}`, sub.id], ['LTRIM', `talk:${sub.target}`, 0, 199],
      ['LPUSH', 'recent', sub.id], ['LTRIM', 'recent', 0, 199],
    ] as Cmd[]),
    ['HSET', `user:${sub.contributor}`, 'name', sub.name, 'avatar', sub.avatar],
    ['HINCRBY', `user:${sub.contributor}`, 'submitted', 1],
  );
  return sub;
}

export async function getSubs(ids: string[]): Promise<Submission[]> {
  if (!ids.length) return [];
  const [vals] = await redis<(string | null)[]>(['MGET', ...ids.map((i) => `sub:${i}`)]);
  return vals.filter(Boolean).map((v) => JSON.parse(v!));
}

/** Monday (UTC) of this week, YYYY-MM-DD: the key for weekly traction counters `stats:{week}`. */
export const weekKey = (t: number | string | Date = Date.now()) => {
  const d = new Date(t); const day = (d.getUTCDay() + 6) % 7;
  d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
};
export const bump = (field: string, by = 1): Cmd => ['HINCRBY', `stats:${weekKey()}`, field, by];

/** The public Discussion of an entry: decided posts only. New posts stay hidden until reviewers decide them. */
export async function talkFor(target: string, n = 50) {
  const [ids] = await redis<string[]>(['LRANGE', `talk:${target}`, 0, 199]);
  return (await getSubs(ids)).filter((s) => ['accepted', 'partial', 'rejected'].includes(s.status) && !s.hidden).slice(0, n);
}
/** Posts still waiting for review on an entry: shown to signed-in people only, labelled "awaiting review", for voting. */
export async function pendingFor(target: string, n = 50) {
  const [ids] = await redis<string[]>(['LRANGE', `talk:${target}`, 0, 199]);
  return (await getSubs(ids)).filter((s) => s.status === 'pending' && !s.hidden).slice(0, n);
}

/** Public view: never includes private identifiers. */
export const publicSub = (s: Submission) => ({
  id: s.id, channel: s.channel, contributor: s.contributor, name: s.name, avatar: s.avatar, target: s.target,
  kind: s.kind, text: s.text, links: s.links, fields: s.fields, submitted: s.submitted, status: s.status, note: s.note ?? null,
  files: (s.files ?? []).map((f) => ({ name: f.name, type: f.type, url: `/api/file?p=${encodeURIComponent(f.path)}` })),
});

/* ---------- votes: one per contributor per item; dir = 1 (up) or -1 (down) ---------- */
export async function vote(item: string, contributor: string, dir: 1 | -1 | 0) {
  const [prev] = await redis<string | null>(['HGET', `votes:${item}`, contributor]);
  const p = prev ? Number(prev) : 0;
  const cmds: Cmd[] = [];
  if (dir === 0) cmds.push(['HDEL', `votes:${item}`, contributor]); else cmds.push(['HSET', `votes:${item}`, contributor, dir]);
  if (p === 1) cmds.push(['HINCRBY', `tally:${item}`, 'up', -1]);
  if (p === -1) cmds.push(['HINCRBY', `tally:${item}`, 'down', -1]);
  if (dir === 1) cmds.push(['HINCRBY', `tally:${item}`, 'up', 1]);
  if (dir === -1) cmds.push(['HINCRBY', `tally:${item}`, 'down', 1]);
  if (!p && dir) cmds.push(['HINCRBY', `user:${contributor}`, 'votes', 1], bump('votes'));
  if (p && !dir) cmds.push(['HINCRBY', `user:${contributor}`, 'votes', -1]);
  cmds.push(['LPUSH', 'audit:votes', JSON.stringify({ ts: new Date().toISOString(), actor: contributor, action: 'vote', subject: item, note: String(dir) })], ['LTRIM', 'audit:votes', 0, 19999]);
  await redis(...cmds);
  return tallies([item]).then((t) => t[item]);
}

export async function tallies(items: string[]) {
  const res = await redis<string[]>(...items.map((i) => ['HGETALL', `tally:${i}`] as Cmd));
  const out: Record<string, { up: number; down: number }> = {};
  items.forEach((it, i) => {
    const arr = res[i] ?? []; const o: Record<string, number> = {};
    for (let j = 0; j < arr.length; j += 2) o[arr[j]] = Number(arr[j + 1]);
    out[it] = { up: Math.max(0, o.up ?? 0), down: Math.max(0, o.down ?? 0) };
  });
  return out;
}

export async function myVotes(items: string[], contributor: string) {
  const res = await redis<string | null>(...items.map((i) => ['HGET', `votes:${i}`, contributor] as Cmd));
  return Object.fromEntries(items.map((it, i) => [it, res[i] ? Number(res[i]) : 0]));
}

/* ---------- parse free-text submissions (email / WhatsApp) ---------- */
const TAG_KIND: Record<string, Kind> = {
  correction: 'correction', wrong: 'correction', fix: 'correction', insight: 'insight', context: 'insight',
  source: 'source', ref: 'source', confirm: 'endorse', endorse: 'endorse', verified: 'endorse',
  new: 'new-term', newterm: 'new-term', term: 'new-term', fact: 'new-fact', sighting: 'sighting', seen: 'sighting', report: 'sighting',
};
/**
 * "#correction #krishna The 16,108 wives claim… https://youtu.be/x"
 * → kind=correction, target=dictionary/krishna (if known), links=[…]
 */
export function parseFreeText(raw: string, knownSlugs: Set<string>) {
  const text = raw.trim().slice(0, 5000);
  const tags = [...text.matchAll(/#([\p{L}\p{N}_-]+)/gu)].map((m) => m[1].toLowerCase());
  const links = [...new Set([...text.matchAll(/https?:\/\/[^\s<>)"]+/g)].map((m) => m[0]))].slice(0, 5);
  let kind: Kind = links.some((l) => /reddit|youtu|instagram|facebook|x\.com|twitter|quora|whatsapp/.test(l)) ? 'sighting' : 'correction';
  let target = 'new';
  for (const t of tags) {
    const norm = t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/_/g, '-');
    if (TAG_KIND[norm]) kind = TAG_KIND[norm];
    else if (knownSlugs.has(`dictionary/${norm}`)) target = `dictionary/${norm}`;
    else if (knownSlugs.has(`facts/${norm}`)) target = `facts/${norm}`;
  }
  const fields: Record<string, string> = {};
  // basis: #book / #scripture → primary, #guru / #tradition → tradition, #knowhow / #experience → knowhow; else unstated
  if (tags.some((t) => ['book', 'scripture', 'verse', 'shastra'].includes(t))) fields.basis = 'primary';
  else if (tags.some((t) => ['guru', 'tradition', 'parampara', 'family'].includes(t))) fields.basis = 'tradition';
  else if (tags.some((t) => ['knowhow', 'experience', 'practice', 'personal'].includes(t))) fields.basis = 'knowhow';
  else fields.basis = 'unstated';
  if (kind === 'sighting' && links[0]) { fields.url = links[0]; fields.platform = platformOf(links[0]); }
  return { kind, target, links, fields, text };
}
export const platformOf = (u: string) =>
  /reddit/.test(u) ? 'reddit' : /youtu/.test(u) ? 'youtube' : /instagram/.test(u) ? 'instagram' : /x\.com|twitter/.test(u) ? 'x'
    : /facebook|fb\./.test(u) ? 'facebook' : /quora/.test(u) ? 'quora' : /whatsapp|wa\.me/.test(u) ? 'whatsapp' : 'other';
