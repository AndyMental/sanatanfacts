/**
 * Submissions queue.
 *  op=list     reviewers, moderators, admins: the queue (scope=all adds decided and hidden items for managers)
 *  op=signoff  reviewers: approve / partial / reject with a reason; 3 agreeing sign-offs decide the item
 *  op=decide   super admin only: override, decide without 3 sign-offs
 *  op=assign   moderators/admins: put submissions on a review session's agenda
 *  op=hide     moderators/admins: hide (spam, abuse) or unhide
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, subsById, pendingIds, allSubs, visibleDrives, decideSubs, signOff, hideSubs, assignSubs, DECISIONS, names, type AdminSub } from '../../../lib/admin';
import { SIGNOFFS_NEEDED } from '../../../lib/roles';
import { notify, siteUrl } from '../../../lib/mail';
import { emailFor } from '../../../lib/people';
export const prerender = false;
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const Note = z.string().trim().min(3).max(1000);
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('list'), scope: z.enum(['pending', 'all']).default('pending') }),
  z.object({ credential: Cred, op: z.literal('signoff'), ids: z.array(Id).min(1).max(200), vote: z.enum(['approve', 'partial', 'reject']), note: Note, drive: Id.optional() }),
  z.object({ credential: Cred, op: z.literal('decide'), ids: z.array(Id).min(1).max(200), status: z.enum(DECISIONS), note: Note, drive: Id.optional() }),
  z.object({ credential: Cred, op: z.literal('assign'), ids: z.array(Id).min(1).max(200), drive: Id }),
  z.object({ credential: Cred, op: z.literal('hide'), ids: z.array(Id).min(1).max(200), hidden: z.boolean(), note: Note }),
]);
const view = (s: AdminSub, me: string) => ({
  id: s.id, channel: s.channel, contributor: s.contributor, name: s.name, avatar: s.avatar, target: s.target, kind: s.kind,
  text: s.text, links: s.links, fields: s.fields, submitted: s.submitted, status: s.status, note: s.note ?? null,
  decidedAt: s.decidedAt ?? null, decidedBy: s.decidedBy ?? null, drive: s.drive ?? null,
  hidden: !!s.hidden, hiddenNote: s.hiddenNote ?? null, applied: s.applied ?? null,
  signoffs: Object.entries(s.signoffs ?? {}).map(([by, x]) => ({ by, ...x })), mine: s.signoffs?.[me]?.v ?? null,
});

/** Tell contributors (when we know their email) that their submission was decided. */
async function tellContributors(ids: string[]) {
  for (const s of await subsById(ids)) {
    const label = s.status === 'accepted' ? 'accepted' : s.status === 'partial' ? 'partly accepted' : 'not accepted';
    const link = /^(facts|dictionary)\//.test(s.target) ? `${siteUrl()}/${s.target}#talk` : `${siteUrl()}/me`;
    await notify(await emailFor(s.contributor), `Your Sanatan Facts submission was ${label}`, [
      `Thank you for your ${s.kind} on ${s.target}. Our reviewers looked at it and it was ${label}.`,
      `Their note: ${s.note ?? ''}`, ['See it on the site', link],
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
    subs.sort((x, y) => x.submitted.localeCompare(y.submitted));
    const who = await names(subs.flatMap((s) => [s.decidedBy ?? '', ...Object.keys(s.signoffs ?? {})]).filter(Boolean));
    return json(200, {
      items: subs.map((s) => view(s, a.who.contributor)), deciders: who, needed: SIGNOFFS_NEEDED,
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
  if (body.drive && !drives.some((d) => d.id === body.drive)) return json(404, { error: 'Session not found' });
  if (body.op === 'signoff') {
    if (!a.canSignOff) return json(403, { error: 'Only reviewers sign off submissions.' });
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
