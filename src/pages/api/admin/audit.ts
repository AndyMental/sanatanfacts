/** Audit log: every admin write. Filtered server-side by action prefix, actor and text. Managers only. */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, readAudit, names } from '../../../lib/admin';
export const prerender = false;
const Body = z.object({
  credential: Cred, action: z.string().max(40).default(''), actor: z.string().max(40).default(''),
  q: z.string().max(100).default(''), limit: z.number().int().min(1).max(5000).default(500),
});
export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body, 'manage');
  if ('error' in g) return g.error;
  const { body } = g;
  const all = await readAudit();
  const q = body.q.toLowerCase();
  const rows = all.filter((e) => (!body.action || e.action.startsWith(body.action)) && (!body.actor || e.actor === body.actor)
    && (!q || `${e.action} ${e.subject} ${e.note ?? ''}`.toLowerCase().includes(q))).slice(0, body.limit);
  const actions = [...new Set(all.map((e) => e.action))].sort();
  const nm = await names([...new Set(all.map((e) => e.actor))]);
  return json(200, { entries: rows, total: all.length, actions, names: nm });
};
