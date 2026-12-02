/**
 * The bridge between the review desk and the content in git, used by .github/workflows/apply-decisions.yml.
 * Header `x-apply-key: $APPLY_KEY` required (404 otherwise).
 *  GET                      decided submissions waiting to be applied (accepted / partial, not yet in a pull request)
 *  POST {op:'mark', ids, state:'pr', pr}   they are in a pull request now
 *  POST {op:'mark', ids, state:'applied'}  that pull request was merged; leaves the queue
 */
import type { APIRoute } from 'astro';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { redis, storeReady, publicSub } from '../../lib/store';
import { subsById, names, type AdminSub } from '../../lib/admin';
export const prerender = false;

const ok = (request: Request) => {
  const want = process.env.APPLY_KEY; const got = request.headers.get('x-apply-key');
  if (!want || !got) return false;
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(want), h(got));
};
const json = (status: number, data: unknown) => Response.json(data, { status, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

export const GET: APIRoute = async ({ request }) => {
  if (!ok(request) || !storeReady()) return new Response('Not found', { status: 404 });
  const [ids] = await redis<string[]>(['ZRANGE', 'apply:queue', 0, 99]);
  const subs = (await subsById(ids ?? [])).filter((s) => s.status === 'accepted' || s.status === 'partial').filter((s) => !s.applied);
  const who = await names(subs.flatMap((s) => Object.keys(s.signoffs ?? {})));
  return json(200, { items: subs.map((s: AdminSub) => ({
    ...publicSub(s), decidedAt: s.decidedAt ?? null,
    reviewers: Object.entries(s.signoffs ?? {}).map(([c, x]) => ({ name: who[c]?.name ?? c, vote: x.v, note: x.note })),
  })) });
};

const Body = z.object({ op: z.literal('mark'), ids: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,40}$/)).min(1).max(200), state: z.enum(['pr', 'applied']), pr: z.string().url().max(300).optional() });
export const POST: APIRoute = async ({ request }) => {
  if (!ok(request) || !storeReady()) return new Response('Not found', { status: 404 });
  const b = Body.safeParse(await request.json().catch(() => null));
  if (!b.success) return json(400, { error: 'bad request' });
  const subs = await subsById(b.data.ids);
  const at = new Date().toISOString();
  const cmds: (string | number)[][] = [];
  for (const s of subs) {
    cmds.push(['SET', `sub:${s.id}`, JSON.stringify({ ...s, applied: { state: b.data.state, pr: b.data.pr ?? s.applied?.pr, at } })]);
    if (b.data.state === 'applied') cmds.push(['ZREM', 'apply:queue', s.id]);
    cmds.push(['LPUSH', 'audit', JSON.stringify({ ts: at, actor: 'apply-bot', action: `submission.${b.data.state === 'pr' ? 'in-pr' : 'applied'}`, subject: `sub:${s.id}`, ...(b.data.pr ? { note: b.data.pr } : {}) })]);
  }
  if (cmds.length) await redis(...cmds);
  return json(200, { marked: subs.map((s) => s.id) });
};
