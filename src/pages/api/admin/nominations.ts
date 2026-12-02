/**
 * Nominations queue.
 *  op=list    administrators and the super admin. Private email + phone for the super admin only.
 *  op=decide  approve (with granted roles) / needs-info / reject, each with a note shown to (and emailed to) the nominee.
 *  op=invite  invite someone directly by email with roles; granted when they first sign in (emailed a link).
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, allNominations, mgetJson, grantCmds, auditCmds } from '../../../lib/admin';
import { redis } from '../../../lib/store';
import { ROLES, ROLE_INFO, type Invite, type Nomination } from '../../../lib/roles';
import { notify, siteUrl } from '../../../lib/mail';
import { emailFor, inviteKey, userByEmail, claimInvite } from '../../../lib/people';
export const prerender = false;
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('list'), status: z.enum(['open', 'all']).default('open') }),
  z.object({ credential: Cred, op: z.literal('decide'), id: Id, action: z.enum(['approve', 'needs-info', 'reject']), granted: z.array(z.enum(ROLES)).max(4).default([]), note: z.string().trim().max(1000).default('') }),
  z.object({ credential: Cred, op: z.literal('invite'), email: z.string().trim().toLowerCase().email().max(200), roles: z.array(z.enum(ROLES)).min(1).max(3), note: z.string().trim().max(500).default('') }),
]);
const labels = (r: string[]) => r.map((x) => ROLE_INFO[x as keyof typeof ROLE_INFO]?.label ?? x).join(', ');
export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body, 'nominate');
  if ('error' in g) return g.error;
  const { a, body } = g;

  if (body.op === 'invite') {
    const inv: Invite = { roles: body.roles, by: a.who.contributor, at: new Date().toISOString(), ...(body.note ? { note: body.note } : {}) };
    await redis(['SET', inviteKey(body.email), JSON.stringify(inv), 'EX', 60 * 60 * 24 * 30], ...auditCmds(a, 'invite.sent', `roles:${body.roles.join(',')}`, body.note));
    // already signed up: grant now
    const u = await userByEmail(body.email);
    if (u?.contributor) await claimInvite({ contributor: u.contributor, name: u.name, avatar: u.image ?? '', email: u.email });
    await notify(body.email, `You are invited to volunteer with Sanatan Facts`, [
      `${a.who.name} has invited you to join Sanatan Facts as: ${labels(body.roles)}.`,
      ...(body.note ? [body.note] : []),
      'Sign in with this email address (we send you a 6-digit code, no password) and your role is ready.',
      ['Open Sanatan Facts', `${siteUrl()}/me`],
    ]);
    return json(200, { invited: true, roles: body.roles, alreadySignedUp: !!u });
  }

  if (body.op === 'list') {
    let noms = await allNominations();
    if (body.status === 'open') noms = noms.filter((n) => n.status === 'pending' || n.status === 'needs-info');
    noms.sort((x, y) => y.submitted.localeCompare(x.submitted));
    let emails: (string | null)[] = [];
    if (a.canSeePrivate && noms.length) [emails] = await redis<(string | null)[]>(['MGET', ...noms.map((n) => `email:${n.contributor}`)]);
    return json(200, {
      isAdmin: a.isAdmin, canSeePrivate: a.canSeePrivate,
      items: noms.map((n, i) => {
        const { phone, ...pub } = n;
        return a.canSeePrivate ? { ...pub, phone: phone ?? null, email: emails[i] ?? null } : pub;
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
  const msg: Record<string, string> = {
    approved: `Welcome! Your nomination was approved. You are now: ${labels(granted)}.`,
    'needs-info': 'Thank you for nominating yourself. We need a little more information before we can decide.',
    rejected: 'Thank you for nominating yourself. We are not able to take this further right now.',
  };
  await notify(await emailFor(n.contributor), 'Your Sanatan Facts nomination', [msg[status], ...(body.note ? [`Note from the team: ${body.note}`] : []), ['Open My profile', `${siteUrl()}/me`]]);
  return json(200, { id: n.id, status, granted });
};
