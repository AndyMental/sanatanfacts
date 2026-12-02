/**
 * Bootcamps and discussion drives.
 *  op=list    managers: all drives; reviewers: drives they are invited to.
 *  op=save    managers: create (no id) or edit a drive, including marking it done / cancelled.
 *  op=agenda  the drive's targets with their current status (for the call and the export).
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, visibleDrives, getDrive, newId, auditCmds, names, subsById, isEntrySlug } from '../../../lib/admin';
import { redis } from '../../../lib/store';
import type { Drive } from '../../../lib/roles';
export const prerender = false;
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const Contributor = z.string().regex(/^[a-z]_[0-9a-z]{4,16}$/);
const Target = z.string().regex(/^([A-Za-z0-9_-]{1,40}|(facts|dictionary)\/[a-z0-9-]{1,80})$/);
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('list') }),
  z.object({ credential: Cred, op: z.literal('agenda'), id: Id }),
  z.object({
    credential: Cred, op: z.literal('save'), id: Id.optional(),
    kind: z.enum(['bootcamp', 'discussion-drive']), title: z.string().trim().min(3).max(120),
    start: z.string().datetime({ offset: true }), durationMin: z.number().int().min(15).max(600),
    zoomUrl: z.string().url().max(500).regex(/^https:\/\//).optional().or(z.literal('')),
    coordinator: Contributor.optional(), reviewers: z.array(Contributor).max(100).default([]),
    targets: z.array(Target).max(500).default([]), status: z.enum(['planned', 'done', 'cancelled']).default('planned'),
    notes: z.string().trim().max(2000).optional(),
  }),
]);
export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body);
  if ('error' in g) return g.error;
  const { a, body } = g;
  if (body.op === 'list') {
    const ds = (await visibleDrives(a)).sort((x, y) => y.start.localeCompare(x.start));
    const nm = await names(ds.flatMap((d) => [d.coordinator, ...d.reviewers]));
    return json(200, { drives: ds, names: nm, canManage: a.canManage });
  }
  if (body.op === 'agenda') {
    const d = (await visibleDrives(a)).find((x) => x.id === body.id);
    if (!d) return json(404, { error: 'Drive not found' });
    const subIds = d.targets.filter((t) => !isEntrySlug(t));
    const entries = d.targets.filter(isEntrySlug);
    const subs = await subsById(subIds);
    const lists = entries.length ? await redis<string[]>(...entries.map((e) => ['LRANGE', `talk:${e}`, 0, 199])) : [];
    const entrySubs = await Promise.all(lists.map((ids) => subsById(ids ?? [])));
    const nm = await names([d.coordinator, ...d.reviewers]);
    return json(200, {
      drive: d, names: nm,
      items: [
        ...subs.map((s) => ({ type: 'submission', id: s.id, target: s.target, kind: s.kind, basis: s.fields?.basis ?? '', status: s.status, text: s.text.slice(0, 280), note: s.note ?? null, name: s.name })),
        ...subIds.filter((i) => !subs.some((s) => s.id === i)).map((i) => ({ type: 'submission', id: i, target: '', kind: '', basis: '', status: 'missing', text: '', note: null, name: '' })),
        ...entries.map((e, i) => ({ type: 'entry', id: e, target: e, open: entrySubs[i].filter((s) => s.status === 'pending').length, total: entrySubs[i].length, status: entrySubs[i].some((s) => s.status === 'pending') ? 'open' : 'clear' })),
      ],
    });
  }
  if (!a.canManage) return json(403, { error: 'Coordinators and admins only.' });
  const prev = body.id ? await getDrive(body.id) : null;
  if (body.id && !prev) return json(404, { error: 'Drive not found' });
  const d: Drive = {
    id: prev?.id ?? newId(), kind: body.kind, title: body.title, start: new Date(body.start).toISOString(), durationMin: body.durationMin,
    ...(body.zoomUrl ? { zoomUrl: body.zoomUrl } : {}),
    coordinator: body.coordinator ?? prev?.coordinator ?? a.who.contributor,
    reviewers: [...new Set(body.reviewers)], targets: [...new Set(body.targets)], status: body.status,
    ...(body.notes ? { notes: body.notes } : {}),
  };
  const action = !prev ? 'drive.create' : prev.status !== d.status ? `drive.${d.status}` : 'drive.edit';
  // submissions listed on the agenda are tagged with this drive (unless already on another), so throughput reports count them
  const tag = (await subsById(d.targets.filter((t) => !isEntrySlug(t)))).filter((s) => !s.drive);
  await redis(['SET', `event:${d.id}`, JSON.stringify(d)], ['ZADD', 'events', Date.parse(d.start), d.id],
    ...tag.map((s) => ['SET', `sub:${s.id}`, JSON.stringify({ ...s, drive: d.id })]), ...auditCmds(a, action, `event:${d.id}`, d.title));
  return json(200, { drive: d });
};
