import type { APIRoute } from 'astro';
import { terms, facts, allMisconceptions } from '../lib/data';
import { datasetCard } from '../lib/datacard';
export const GET: APIRoute = async () => {
  const T = await terms();
  const byCategory = T.reduce<Record<string, number>>((a, t) => ((a[t.data.category] = (a[t.data.category] ?? 0) + 1), a), {});
  const md = datasetCard({ terms: T.length, facts: (await facts()).length, claims: (await allMisconceptions()).length, byCategory, generated: new Date().toISOString().slice(0, 10) });
  return new Response(md, { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
};
