/** Compact client-side index for instant (as-you-type) search. */
import type { APIRoute } from 'astro';
import { terms, facts, CATEGORY_LABELS } from '../../lib/data';
export const GET: APIRoute = async () => {
  const T = (await terms()).map((t) => ({ i: `dictionary/${t.id}`, t: t.data.term, d: t.data.devanagari ?? '', a: [t.data.iast ?? '', ...t.data.aliases].filter(Boolean).join('|'),
    s: t.data.search_terms.slice(0, 4).join('|'), g: t.data.tags.join('|'), c: CATEGORY_LABELS[t.data.category] ?? t.data.category, x: t.data.short.length > 96 ? t.data.short.slice(0, 93) + '…' : t.data.short }));
  const F = (await facts()).map((f) => ({ i: `facts/${f.id}`, t: f.data.title, d: '', a: '', s: f.data.claim, g: f.data.tags.join('|'), c: 'Explainer', x: f.data.summary.slice(0, 117) + '…' }));
  return Response.json([...T, ...F], { headers: { 'cache-control': 'public, max-age=3600' } });
};
