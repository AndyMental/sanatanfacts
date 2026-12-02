/**
 * Report a post or picture to the moderators (signed-in people). One report per person per post.
 * Three reports from different people hide the post at once until a moderator looks at it.
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { whoFrom } from '../../lib/auth';
import { redis, rateLimited, storeReady, withStep, bump, type Submission } from '../../lib/store';
export const prerender = false;
const REPORT_REASONS = ['spam', 'abuse', 'disrespectful', 'personal-info', 'wrong-picture', 'other'] as const;
const AUTO_HIDE_AT = 3;
const Body = z.object({ sub: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), reason: z.enum(REPORT_REASONS), text: z.string().trim().max(1000).default('') });
const json = (status: number, data: unknown) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (!storeReady()) return json(503, { error: 'Not available yet.' });
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success) return json(400, { error: 'Please choose a reason.' });
  const who = await whoFrom(request);
  if (!who) return json(401, { error: 'Please sign in to report a post.' });
  if (await rateLimited(`${who.contributor}:report`, 20)) return json(429, { error: 'Too many reports this hour.' });
  const [raw] = await redis<string | null>(['GET', `sub:${p.data.sub}`]);
  const s = raw ? (JSON.parse(raw) as Submission) : null;
  if (!s) return json(404, { error: 'Post not found.' });
  if (s.contributor === who.contributor) return json(400, { error: 'You can withdraw your own post from My profile.' });
  const [added] = await redis<number>(['SADD', `reported:${s.id}`, who.contributor]);
  if (!added) return json(200, { ok: true, already: true });
  const id = randomUUID().slice(0, 8); const at = new Date().toISOString();
  const [n] = await redis<number>(['SCARD', `reported:${s.id}`]);
  const cmds: (string | number)[][] = [
    ['SET', `report:${id}`, JSON.stringify({ id, sub: s.id, target: s.target, by: who.contributor, reason: p.data.reason, text: p.data.text, at, status: 'open' })],
    ['ZADD', 'reports:open', Date.now(), id], bump('reports'),
    ['LPUSH', 'audit', JSON.stringify({ ts: at, actor: who.contributor, action: 'report.new', subject: `sub:${s.id}`, note: p.data.reason })],
  ];
  if (n >= AUTO_HIDE_AT && !s.hidden) {
    cmds.push(['SET', `sub:${s.id}`, JSON.stringify(withStep({ ...s, hidden: true, hiddenBy: 'system', hiddenNote: `Hidden after ${n} reports; waiting for a moderator.` }, 'system', 'hidden', `${n} reports`))],
      ['LREM', 'queue:pending', 0, s.id], ['LPUSH', 'audit', JSON.stringify({ ts: at, actor: 'system', action: 'submission.auto-hide', subject: `sub:${s.id}`, note: `${n} reports` })]);
  }
  await redis(...cmds);
  return json(201, { ok: true });
};
