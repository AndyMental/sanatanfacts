/**
 * Submissions queue.
 *  op=list     reviewers, moderators, admins: the queue (scope=all adds decided and hidden items for managers)
 *  op=signoff  reviewers: approve / partial / reject with a reason; 3 agreeing sign-offs decide the item
 *  op=decide   super admin only: override, decide without 3 sign-offs
 *  op=assign   moderators/admins: put submissions on a review session's agenda
 *  op=hide     moderators/admins: hide (spam, abuse) or unhide
 *  op=spam     moderators/admins: likely spam: confirm (not accepted, sender blocked) or release (back into the queue)
 *  op=spamcheck moderators/admins: run the spam check again on waiting items
 *  op=duplicate reviewers, moderators, admins: join an item into an earlier one (`of`), or dismiss the match (`of: null`).
 *               One confirmation is enough (no 3 sign-offs).
 * First in, first out: outside a review session a reviewer may only sign off the oldest open items (TURN_WINDOW).
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, subsById, pendingIds, allSubs, visibleDrives, decideSubs, signOff, hideSubs, assignSubs, markDuplicate, judgeSpam, rescanSpam, spamIds, DECISIONS, names, type AdminSub } from '../../../lib/admin';
import { inTurn, tellPerson, TURN_WINDOW } from '../../../lib/flow';
import { tallies } from '../../../lib/store';
import { SIGNOFFS_NEEDED } from '../../../lib/roles';
import { siteUrl } from '../../../lib/mail';
export const prerender = false;
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const Note = z.string().trim().min(3).max(1000);
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('list'), scope: z.enum(['pending', 'all']).default('pending') }),
  z.object({ credential: Cred, op: z.literal('signoff'), ids: z.array(Id).min(1).max(200), vote: z.enum(['approve', 'partial', 'reject']), note: Note, drive: Id.optional() }),
  z.object({ credential: Cred, op: z.literal('decide'), ids: z.array(Id).min(1).max(200), status: z.enum(DECISIONS), note: Note, drive: Id.optional() }),
  z.object({ credential: Cred, op: z.literal('assign'), ids: z.array(Id).min(1).max(200), drive: Id }),
  z.object({ credential: Cred, op: z.literal('hide'), ids: z.array(Id).min(1).max(200), hidden: z.boolean(), note: Note }),
  z.object({ credential: Cred, op: z.literal('duplicate'), id: Id, of: Id.nullable(), note: Note }),
  z.object({ credential: Cred, op: z.literal('spam'), ids: z.array(Id).min(1).max(200), action: z.enum(['confirm', 'release']), note: Note }),
  z.object({ credential: Cred, op: z.literal('spamcheck'), ids: z.array(Id).min(1).max(50) }),
]);
const view = (s: AdminSub, me: string) => ({
  id: s.id, channel: s.channel, contributor: s.contributor, name: s.name, avatar: s.avatar, target: s.target, kind: s.kind,
  text: s.text, links: s.links, fields: s.fields, submitted: s.submitted, status: s.status, note: s.note ?? null,
  decidedAt: s.decidedAt ?? null, decidedBy: s.decidedBy ?? null, drive: s.drive ?? null,
  hidden: !!s.hidden, hiddenNote: s.hiddenNote ?? null, applied: s.applied ?? null,
  signoffs: Object.entries(s.signoffs ?? {}).map(([by, x]) => ({ by, ...x })), mine: s.signoffs?.[me]?.v ?? null,
  files: (s.files ?? []).map((f) => ({ ...f, url: `/api/file?p=${encodeURIComponent(f.path)}` })),
  appeal: s.appeal ? { ...s.appeal, files: s.appeal.files.map((f) => ({ ...f, url: `/api/file?p=${encodeURIComponent(f.path)}` })) } : null,
  pastReviewers: s.pastReviewers ?? [], dups: s.dups ?? [], duplicateOf: s.duplicateOf ?? null,
  escalated: s.escalated ?? null, moderator: s.moderator ?? null, history: s.history ?? [],
  spam: s.spam ? { level: s.spam.level, score: s.spam.score, why: s.spam.why, ai: s.spam.ai, released: !!s.spam.released } : null,
});

/** Tell contributors (when we know their email) that their submission was decided. */
async function tellContributors(ids: string[]) {
  for (const s of await subsById(ids)) {
    const label = s.status === 'accepted' ? 'accepted' : s.status === 'partial' ? 'partly accepted' : 'not accepted';
    const link = /^(facts|dictionary)\//.test(s.target) ? `${siteUrl()}/${s.target}#talk` : `${siteUrl()}/me`;
    await tellPerson(s.contributor, `Your Sanatan Facts submission was ${label}`, [
      `Thank you for your ${s.kind} on ${s.target}. Our reviewers looked at it and it was ${label}.`,
      `Their note: ${s.note ?? ''}`,
      ...(s.status === 'rejected' && !s.appeal ? ['If you have proof they missed, you can ask for a second look once, from My profile, with the proof attached.'] : []),
      ['See it on the site', link],
    ]);
  }
}

export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body, 'review');
  if ('error' in g) return g.error;
  const { a, body } = g;
  const drives = await visibleDrives(a);

  if (body.op === 'list') {
    let subs: AdminSub[];
    if (a.canManage && body.scope === 'all') subs = await allSubs();
    else subs = (await subsById(await pendingIds())).filter((s) => !s.hidden);
    // managers also see the "Likely spam" lane (held items wait outside the queue)
    if (a.canManage && body.scope !== 'all') subs = [...subs, ...(await subsById(await spamIds())).filter((s) => s.status === 'pending')];
    const queue = (await subsById(await pendingIds())).filter((s) => !s.hidden); // FIFO order (oldest first)
    const turn = inTurn(queue, a.who.contributor);
    const order = new Map(queue.map((s, i) => [s.id, i]));
    subs.sort((x, y) => (order.get(x.id) ?? 1e9) - (order.get(y.id) ?? 1e9) || x.submitted.localeCompare(y.submitted));
    const votes = subs.length ? await tallies(subs.map((s) => `sub/${s.id}`)) : {};
    const who = await names(subs.flatMap((s) => [s.decidedBy ?? '', s.moderator ?? '', ...Object.keys(s.signoffs ?? {}), ...(s.history ?? []).map((h) => h.by)]).filter((c) => c && c !== 'system'));
    return json(200, {
      items: subs.map((s) => ({ ...view(s, a.who.contributor), inTurn: turn.has(s.id), place: order.has(s.id) ? order.get(s.id)! + 1 : null, votes: votes[`sub/${s.id}`] ?? { up: 0, down: 0 } })),
      deciders: who, needed: SIGNOFFS_NEEDED, turnWindow: TURN_WINDOW, me: a.who.contributor,
      drives: drives.map((d) => ({ id: d.id, title: d.title, start: d.start, status: d.status })),
    });
  }
  if (body.op === 'assign') {
    if (!a.canManage) return json(403, { error: 'Moderators and administrators only.' });
    const done = await assignSubs(a, body.ids, body.drive);
    return done ? json(200, { assigned: done }) : json(404, { error: 'Session not found' });
  }
  if (body.op === 'hide') {
    if (!a.canManage) return json(403, { error: 'Moderators and administrators only.' });
    return json(200, { done: await hideSubs(a, body.ids, body.hidden, body.note) });
  }
  if (body.op === 'spam' || body.op === 'spamcheck') {
    if (!a.canManage) return json(403, { error: 'Moderators and administrators only.' });
    return json(200, body.op === 'spam' ? await judgeSpam(a, body.ids, body.action, body.note) : { checked: await rescanSpam(a, body.ids) });
  }
  if (body.op === 'duplicate') {
    if (!a.canSignOff && !a.canManage) return json(403, { error: 'Reviewers, moderators and administrators only.' });
    const r = await markDuplicate(a, body.id, body.of, body.note);
    return 'error' in r ? json(400, r) : json(200, r);
  }
  if (body.drive && !drives.some((d) => d.id === body.drive)) return json(404, { error: 'Session not found' });
  if (body.op === 'signoff') {
    if (!a.canSignOff) return json(403, { error: 'Only reviewers sign off submissions.' });
    if (!body.drive) {
      const turn = inTurn((await subsById(await pendingIds())).filter((s) => !s.hidden), a.who.contributor);
      const out = body.ids.filter((i) => !turn.has(i));
      if (out.length) return json(409, { error: `First in, first out: please review the ${TURN_WINDOW} oldest items first (or in a review session). Not in turn: ${out.join(', ')}` });
    }
    const r = await signOff(a, body.ids, body.vote, body.note, body.drive);
    if (r.decided.length) await tellContributors(r.decided.map((d) => d.id));
    return json(200, r);
  }
  // decide = override
  if (!a.canOverride) return json(403, { error: `Only the super admin can decide without ${SIGNOFFS_NEEDED} reviewer sign-offs.` });
  const decided = await decideSubs(a, body.ids, body.status, body.note, body.drive);
  await tellContributors(decided);
  return json(200, { decided });
};
