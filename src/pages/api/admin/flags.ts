/**
 * Reports from the public about posts and pictures (moderators and administrators).
 *  op=list     open reports (or all), with the post
 *  op=resolve  dismiss (post stays / comes back) or hide (post hidden with a note); the reporter is told the outcome
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, mgetJson, subsById, hideSubs, names, auditCmds } from '../../../lib/admin';
import { redis } from '../../../lib/store';
import { tellPerson } from '../../../lib/flow';
export const prerender = false;
type Report = { id: string; sub: string; target: string; by: string; reason: string; text: string; at: string; status: 'open' | 'dismissed' | 'hidden'; note?: string; doneBy?: string; doneAt?: string };
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('list'), scope: z.enum(['open', 'all']).default('open') }),
  z.object({ credential: Cred, op: z.literal('resolve'), ids: z.array(Id).min(1).max(100), action: z.enum(['dismiss', 'hide']), note: z.string().trim().min(3).max(500) }),
]);

export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body, 'manage');
  if ('error' in g) return g.error;
  const { a, body } = g;
  if (body.op === 'list') {
    const [ids] = body.scope === 'open' ? await redis<string[]>(['ZRANGE', 'reports:open', 0, 499]) : await redis<string[]>(['LRANGE', 'reports:done', 0, 499]);
    const reps = (await mgetJson<Report>((ids ?? []).map((i) => `report:${i}`))).filter((r): r is Report => !!r);
    const subs = await subsById([...new Set(reps.map((r) => r.sub))]);
    const nm = await names([...reps.map((r) => r.by), ...subs.map((s) => s.contributor)]);
    return json(200, { items: reps.map((r) => {
      const s = subs.find((x) => x.id === r.sub);
      return { ...r, byName: nm[r.by]?.name ?? r.by, post: s ? { id: s.id, name: s.name, contributor: s.contributor, text: s.text, kind: s.kind, status: s.status, hidden: !!s.hidden, files: (s.files ?? []).map((f) => ({ ...f, url: `/api/file?p=${encodeURIComponent(f.path)}` })) } : null };
    }) });
  }
  const reps = (await mgetJson<Report>(body.ids.map((i) => `report:${i}`))).filter((r): r is Report => !!r && r.status === 'open');
  const at = new Date().toISOString();
  const subIds = [...new Set(reps.map((r) => r.sub))];
  if (body.action === 'hide') await hideSubs(a, subIds, true, body.note);
  else {
    // a post hidden automatically by reports comes back when a moderator dismisses them
    const auto = (await subsById(subIds)).filter((s) => s.hidden && s.hiddenBy === 'system').map((s) => s.id);
    if (auto.length) await hideSubs(a, auto, false, `Reports dismissed: ${body.note}`);
  }
  const cmds: (string | number)[][] = [];
  for (const r of reps) {
    cmds.push(['SET', `report:${r.id}`, JSON.stringify({ ...r, status: body.action === 'hide' ? 'hidden' : 'dismissed', note: body.note, doneBy: a.who.contributor, doneAt: at })],
      ['ZREM', 'reports:open', r.id], ['LPUSH', 'reports:done', r.id], ['LTRIM', 'reports:done', 0, 1999], ...auditCmds(a, `report.${body.action}`, `sub:${r.sub}`, body.note));
  }
  if (cmds.length) await redis(...cmds);
  for (const r of reps) await tellPerson(r.by, 'Thank you for your report', [
    body.action === 'hide' ? 'A moderator looked at the post you reported and has hidden it.' : 'A moderator looked at the post you reported and decided it can stay.',
  ]).catch(() => {});
  return json(200, { done: reps.map((r) => r.id) });
};
