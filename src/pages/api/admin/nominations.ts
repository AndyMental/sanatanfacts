/**
 * Nominations queue.
 *  op=list    managers. Private email + phone are included for admins only.
 *  op=decide  approve (with granted roles) / needs-info / reject, each with a note shown to the nominee.
 *             Coordinators may grant reviewer, moderator, marketeer. Platform admins and the super admin may also grant coordinator.
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, allNominations, mgetJson, grantCmds, auditCmds } from '../../../lib/admin';
import { redis } from '../../../lib/store';
import { ROLES, type Nomination } from '../../../lib/roles';
export const prerender = false;
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('list'), status: z.enum(['open', 'all']).default('open') }),
  z.object({ credential: Cred, op: z.literal('decide'), id: Id, action: z.enum(['approve', 'needs-info', 'reject']), granted: z.array(z.enum(ROLES)).max(4).default([]), note: z.string().trim().max(1000).default('') }),
]);
export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body, 'manage');
  if ('error' in g) return g.error;
  const { a, body } = g;

  if (body.op === 'list') {
    let noms = await allNominations();
    if (body.status === 'open') noms = noms.filter((n) => n.status === 'pending' || n.status === 'needs-info');
    noms.sort((x, y) => y.submitted.localeCompare(x.submitted));
    let emails: (string | null)[] = [];
    if (a.isAdmin && noms.length) [emails] = await redis<(string | null)[]>(['MGET', ...noms.map((n) => `email:${n.contributor}`)]);
    return json(200, {
      isAdmin: a.isAdmin, canGrantCoordinator: a.canGrantCoordinator,
      items: noms.map((n, i) => {
        const { phone, ...pub } = n;
        return a.isAdmin ? { ...pub, phone: phone ?? null, email: emails[i] ?? null } : pub;
      }),
    });
  }

  const [n] = await mgetJson<Nomination>([`nom:${body.id}`]);
  if (!n) return json(404, { error: 'Nomination not found' });
  if (body.action !== 'approve' && body.note.length < 3) return json(400, { error: 'Please write a note to the nominee.' });
  const now = new Date().toISOString();
  const cmds: (string | number)[][] = [];
  let granted: typeof body.granted = [];
  if (body.action === 'approve') {
    granted = body.granted.length ? body.granted : n.roles;
    if (!a.canGrantCoordinator && granted.includes('coordinator')) return json(403, { error: 'Only platform admins and the super admin can grant the coordinator role.' });
    if (!granted.length) return json(400, { error: 'Choose at least one role to grant.' });
    cmds.push(...(await grantCmds(n.contributor, granted, { name: n.name, avatar: n.avatar, languages: n.languages })));
    cmds.push(['ZREM', 'noms:pending', n.id]);
  } else if (body.action === 'reject') cmds.push(['ZREM', 'noms:pending', n.id]);
  else cmds.push(['ZADD', 'noms:pending', Date.parse(n.submitted) || Date.now(), n.id]);
  const status = body.action === 'approve' ? 'approved' : body.action === 'reject' ? 'rejected' : 'needs-info';
  const next: Nomination = { ...n, status, decidedBy: a.who.contributor, decidedAt: now, note: body.note || undefined, ...(granted.length ? { granted } : {}) };
  cmds.unshift(['SET', `nom:${n.id}`, JSON.stringify(next)]);
  cmds.push(...auditCmds(a, `nomination.${status}`, `nom:${n.id}`, [granted.length ? `granted ${granted.join(', ')}` : '', body.note].filter(Boolean).join(' · ')));
  await redis(...cmds);
  return json(200, { id: n.id, status, granted });
};
