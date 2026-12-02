/**
 * Submissions queue.
 *  op=list    managers: pending queue (+ recently decided when scope=all); reviewers: items in their drives
 *  op=assign  managers: put submissions on a drive's agenda
 *  op=decide  accepted / partial / rejected with a public note (bulk); reviewers only for their drive items
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, subsById, pendingIds, allSubs, visibleDrives, reviewerSubIds, decideSubs, assignSubs, DECISIONS, names, type AdminSub } from '../../../lib/admin';
export const prerender = false;
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('list'), scope: z.enum(['pending', 'all']).default('pending') }),
  z.object({ credential: Cred, op: z.literal('assign'), ids: z.array(Id).min(1).max(200), drive: Id }),
  z.object({ credential: Cred, op: z.literal('decide'), ids: z.array(Id).min(1).max(200), status: z.enum(DECISIONS), note: z.string().trim().min(3).max(1000), drive: Id.optional() }),
]);
const view = (s: AdminSub) => ({
  id: s.id, channel: s.channel, contributor: s.contributor, name: s.name, avatar: s.avatar, target: s.target, kind: s.kind,
  text: s.text, links: s.links, fields: s.fields, submitted: s.submitted, status: s.status, note: s.note ?? null,
  decidedAt: s.decidedAt ?? null, decidedBy: s.decidedBy ?? null, drive: s.drive ?? null,
});
export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body);
  if ('error' in g) return g.error;
  const { a, body } = g;
  const drives = await visibleDrives(a);
  const allowed = a.canManage ? null : await reviewerSubIds(drives);

  if (body.op === 'list') {
    let subs: AdminSub[];
    if (allowed) subs = await subsById([...allowed.keys()]);
    else if (body.scope === 'all') subs = await allSubs();
    else subs = await subsById(await pendingIds());
    if (allowed) subs = subs.map((s) => ({ ...s, drive: s.drive ?? allowed.get(s.id) }));
    subs.sort((x, y) => x.submitted.localeCompare(y.submitted));
    const who = await names(subs.map((s) => s.decidedBy ?? '').filter(Boolean));
    return json(200, {
      items: subs.map(view), deciders: who,
      drives: drives.map((d) => ({ id: d.id, title: d.title, start: d.start, status: d.status })),
    });
  }
  if (body.op === 'assign') {
    if (!a.canManage) return json(403, { error: 'Coordinators and admins only.' });
    const done = await assignSubs(a, body.ids, body.drive);
    return done ? json(200, { assigned: done }) : json(404, { error: 'Drive not found' });
  }
  // decide
  if (allowed) {
    const bad = body.ids.filter((i) => !allowed.has(i));
    if (bad.length) return json(403, { error: `Not on your drives: ${bad.join(', ')}` });
  }
  if (body.drive && !drives.some((d) => d.id === body.drive)) return json(404, { error: 'Drive not found' });
  const decided = await decideSubs(a, body.ids, body.status, body.note, body.drive ?? (allowed ? allowed.get(body.ids[0]) : undefined));
  return json(200, { decided });
};
