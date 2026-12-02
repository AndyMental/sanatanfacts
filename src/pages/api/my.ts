/**
 * A signed-in person manages their own submissions and email choices.
 *  op=list      every submission they made (all channels), newest first, with progress, votes, history and files
 *  op=edit      change text / links / pictures while it waits for review (earlier sign-offs are cleared and kept in history)
 *  op=withdraw  take it back while it waits for review
 *  op=appeal    ask for a second look after "not accepted": once per post, proof attached; new reviewers decide
 *  op=prefs     email choice: each event, weekly digest, or none; weekly newsletter on/off
 * Only the owner can act on a post (checked against the session, never the request body).
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { whoFrom } from '../../lib/auth';
import { redis, storeReady, rateLimited, getSubs, withStep, tallies, bump, type Submission } from '../../lib/store';
import { checkDuplicates, prefsOf, tell, type MailPref } from '../../lib/flow';
import { FileRefs, ownFiles, HttpUrl } from '../../lib/files';
import { subscribeSignedIn, unsubscribeEmail } from '../../lib/newsletter';
import { allSubs } from '../../lib/admin';
import { SIGNOFFS_NEEDED } from '../../lib/roles';
export const prerender = false;

const json = (status: number, data: unknown) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const Body = z.discriminatedUnion('op', [
  z.object({ op: z.literal('list') }),
  z.object({ op: z.literal('edit'), id: Id, text: z.string().trim().min(10).max(5000), links: z.array(HttpUrl).max(5).default([]), files: FileRefs('subs').default([]) }),
  z.object({ op: z.literal('withdraw'), id: Id, reason: z.string().trim().max(500).default('') }),
  z.object({ op: z.literal('appeal'), id: Id, text: z.string().trim().min(20).max(3000), files: FileRefs('appeals').min(1, 'Please attach proof (a photo or PDF of the page, verse or source).') }),
  z.object({ op: z.literal('prefs'), mail: z.enum(['each', 'weekly', 'none']).optional(), news: z.boolean().optional() }),
]);

/** Own submission ids; built once from all submissions for people who posted before this list existed. */
async function ownIds(c: string) {
  const [ids, done] = await redis<unknown>(['LRANGE', `subs:by:${c}`, 0, 499], ['GET', `subs:by:${c}:built`]);
  if (done) return ids as string[];
  const mine = (await allSubs()).filter((s) => s.contributor === c).sort((a, b) => b.submitted.localeCompare(a.submitted)).map((s) => s.id);
  await redis(['DEL', `subs:by:${c}`], ...(mine.length ? [['RPUSH', `subs:by:${c}`, ...mine]] : []), ['SET', `subs:by:${c}:built`, '1']);
  return mine;
}

const fileView = (f: { path: string; name: string; type: string }) => ({ name: f.name, type: f.type, path: f.path, url: `/api/file?p=${encodeURIComponent(f.path)}` });

export const POST: APIRoute = async ({ request }) => {
  if (!storeReady()) return json(503, { error: 'Not configured yet.' });
  const who = await whoFrom(request);
  if (!who) return json(401, { error: 'Your sign-in has expired. Please sign in again.' });
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success) return json(400, { error: p.error.issues[0]?.message ?? 'Invalid request' });
  const b = p.data; const c = who.contributor;
  if (await rateLimited(`${c}:my`, 200)) return json(429, { error: 'Too many requests. Please wait a few minutes.' });

  if (b.op === 'list') {
    const subs = await getSubs(await ownIds(c));
    const t = subs.length ? await tallies(subs.map((s) => `sub/${s.id}`)) : {};
    const [q] = await redis<string[]>(['LRANGE', 'queue:pending', 0, -1]);
    const place = new Map((q ?? []).map((id, i) => [id, i + 1]));
    return json(200, {
      needed: SIGNOFFS_NEEDED, prefs: await prefsOf(c),
      items: subs.map((s) => ({
        id: s.id, target: s.target, kind: s.kind, channel: s.channel, text: s.text, links: s.links, fields: s.fields, submitted: s.submitted,
        status: s.status, note: s.note ?? null, hidden: !!s.hidden, hiddenNote: s.hidden ? s.hiddenNote ?? null : null,
        files: (s.files ?? []).map(fileView), duplicateOf: s.duplicateOf ?? null, applied: s.applied?.state ?? null,
        place: place.get(s.id) ?? null, queueLength: q?.length ?? 0,
        // reviewers stay anonymous to the contributor; their votes and reasons are shown in order
        signoffs: Object.values(s.signoffs ?? {}).sort((x, y) => x.at.localeCompare(y.at)).map((x) => ({ v: x.v, note: x.note, at: x.at })),
        appeal: s.appeal ? { at: s.appeal.at, text: s.appeal.text, files: s.appeal.files.map(fileView) } : null,
        canEdit: s.status === 'pending' && !s.hidden, canAppeal: s.status === 'rejected' && !s.appeal && !s.hidden,
        votes: t[`sub/${s.id}`] ?? { up: 0, down: 0 },
        history: (s.history ?? []).map((h) => ({ at: h.at, action: h.action, note: h.action.startsWith('signoff') ? null : h.note ?? null, by: h.by === c ? 'you' : h.by === 'system' ? 'system' : 'team' })),
      })),
    });
  }

  if (b.op === 'prefs') {
    const cmds: (string | number)[][] = [];
    if (b.mail) cmds.push(['HSET', `prefs:${c}`, 'mail', b.mail satisfies MailPref]);
    if (b.news !== undefined) cmds.push(['HSET', `prefs:${c}`, 'news', b.news ? '1' : '0']);
    cmds.push(['LPUSH', 'audit', JSON.stringify({ ts: new Date().toISOString(), actor: c, action: 'prefs.update', subject: `person:${c}`, note: `mail=${b.mail ?? '-'} news=${b.news ?? '-'}` })]);
    await redis(...cmds);
    if (b.news !== undefined && who.email) await (b.news ? subscribeSignedIn(who.email, c) : unsubscribeEmail(who.email)).catch(() => {});
    return json(200, { prefs: await prefsOf(c) });
  }

  const [raw] = await redis<string | null>(['GET', `sub:${b.id}`]);
  const s = raw ? (JSON.parse(raw) as Submission) : null;
  if (!s || s.contributor !== c) return json(404, { error: 'Submission not found.' });
  const audit = (action: string, note = '') => ['LPUSH', 'audit', JSON.stringify({ ts: new Date().toISOString(), actor: c, action, subject: `sub:${s.id}`, ...(note ? { note: note.slice(0, 300) } : {}) })];

  if (b.op === 'edit') {
    if (s.status !== 'pending' || s.hidden) return json(409, { error: 'Only posts waiting for review can be changed.' });
    if (!ownFiles(b.files, 'subs', c)) return json(400, { error: 'Please attach the pictures again.' });
    const hadSignoffs = Object.keys(s.signoffs ?? {}).length;
    let next = withStep({ ...s, text: b.text, links: b.links, files: b.files, signoffs: {}, dups: [], dupChecked: false }, c, 'edited',
      hadSignoffs ? `${hadSignoffs} earlier sign-off(s) cleared: ${Object.values(s.signoffs ?? {}).map((x) => x.v).join(', ')}` : undefined);
    next = { ...next, history: next.history };
    await redis(['SET', `sub:${s.id}`, JSON.stringify(next)], ...b.files.map((f) => ['SET', `filesub:${f.path}`, s.id]), audit('submission.edit', hadSignoffs ? 'sign-offs cleared' : ''));
    await checkDuplicates(next).catch(() => {});
    return json(200, { done: s.id, clearedSignoffs: hadSignoffs });
  }

  if (b.op === 'withdraw') {
    if (s.status !== 'pending') return json(409, { error: 'Only posts waiting for review can be withdrawn.' });
    const next = withStep({ ...s, status: 'withdrawn' as const }, c, 'withdrawn', b.reason);
    await redis(['SET', `sub:${s.id}`, JSON.stringify(next)], ['LREM', 'queue:pending', 0, s.id], bump('withdrawn'), audit('submission.withdraw', b.reason));
    return json(200, { done: s.id });
  }

  // appeal
  if (s.status !== 'rejected' || s.hidden) return json(409, { error: 'A second look can be asked only for posts that were not accepted.' });
  if (s.appeal) return json(409, { error: 'A second look was already asked for this post.' });
  if (!ownFiles(b.files, 'appeals', c)) return json(400, { error: 'Please attach the proof again.' });
  const past = [...new Set([...(s.pastReviewers ?? []), ...Object.keys(s.signoffs ?? {})])];
  const next = withStep({ ...s, status: 'pending' as const, note: undefined, appeal: { at: new Date().toISOString(), text: b.text, files: b.files, round: 2 }, pastReviewers: past, signoffs: {}, escalated: undefined, agedAlerted: false },
    c, 'appeal', `second look asked; earlier decision: not accepted (${s.note ?? ''})`);
  await redis(['SET', `sub:${s.id}`, JSON.stringify(next)], ['RPUSH', 'queue:pending', s.id], ['ZREM', 'decided', s.id], ['HINCRBY', `user:${c}`, 'rejected', -1],
    ...b.files.map((f) => ['SET', `filesub:${f.path}`, s.id]), bump('appeals'), audit('submission.appeal'));
  await tell.appealDone(next).catch(() => {});
  return json(200, { done: s.id });
};
