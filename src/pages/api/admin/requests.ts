/**
 * Data deletion requests (super admin, or a data steward the super admin appointed).
 *  op=list     open requests first, then recent ones
 *  op=purge    delete everything about the person, mark the request done, email them
 *  op=decline  keep the data, with a note (emailed)
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, mgetJson, auditCmds, allSubs } from '../../../lib/admin';
import { redis } from '../../../lib/store';
import { purgePeople, emailFor, usersFor } from '../../../lib/people';
import { notify } from '../../../lib/mail';
import { isAdminEmail, type DeletionRequest } from '../../../lib/roles';
export const prerender = false;
const Contributor = z.string().regex(/^[a-z]_[0-9a-z]{4,16}$/);
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('list') }),
  z.object({ credential: Cred, op: z.literal('purge'), contributor: Contributor, note: z.string().trim().min(3).max(500) }),
  z.object({ credential: Cred, op: z.literal('decline'), contributor: Contributor, note: z.string().trim().min(3).max(500) }),
]);

export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body, 'purge');
  if ('error' in g) return g.error;
  const { a, body } = g;
  if (body.op === 'list') {
    const [ids] = await redis<string[]>(['ZRANGE', 'delreqs', 0, -1]);
    const items = (await mgetJson<DeletionRequest>((ids ?? []).map((c) => `delreq:${c}`))).filter((x): x is DeletionRequest => !!x);
    const [counts] = ids?.length ? [await redis<(string | null)[]>(...ids.map((c) => ['HGET', `user:${c}`, 'submitted']))] : [[]];
    return json(200, { items: items.map((r, i) => ({ ...r, submitted: Number(counts[i] ?? 0) })).sort((x, y) => (x.status === 'open' ? 0 : 1) - (y.status === 'open' ? 0 : 1) || y.at.localeCompare(x.at)) });
  }
  const [r] = await mgetJson<DeletionRequest>([`delreq:${body.contributor}`]);
  if (!r) return json(404, { error: 'Request not found' });
  const email = await emailFor(body.contributor);
  if (body.op === 'decline') {
    await redis(['SET', `delreq:${body.contributor}`, JSON.stringify({ ...r, status: 'declined', note: body.note, by: a.who.contributor, decidedAt: new Date().toISOString() })], ...auditCmds(a, 'delete.declined', `person:${body.contributor}`, body.note));
    await notify(email, 'Your Sanatan Facts data request', ['We looked at your request to delete your data and are keeping it for now.', `Note from the team: ${body.note}`, 'Reply to this email if you have questions.']);
    return json(200, { declined: body.contributor });
  }
  if ((await usersFor(body.contributor)).some((u) => isAdminEmail(u.email))) return json(400, { error: 'The super admin cannot be purged.' });
  const out = await purgePeople([body.contributor], allSubs);
  await redis(['DEL', `delreq:${body.contributor}`], ['ZREM', 'delreqs', body.contributor], ...auditCmds(a, 'delete.done', `person:${body.contributor}`, `${body.note} (${out.submissions} submission(s) removed)`));
  await notify(email, 'Your Sanatan Facts data has been deleted', ['As you asked, we have deleted your account, your submissions and your profile from Sanatan Facts.', 'Entries that were already improved with your help stay as they are, without your name.']);
  return json(200, out);
};
