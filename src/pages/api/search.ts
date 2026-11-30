/** Semantic (kNN) search: embed the query, cosine-match against every entry's vector. Results are CDN-cached per query. */
import type { APIRoute } from 'astro';
import { embed } from 'ai';
import vectors from '../../data/vectors.json';

export const prerender = false;
type V = { model: string; dims: number; items: Record<string, { h: string; v: string }> };
const V_ = vectors as unknown as V;

let ids: string[] | null = null; let mat: Float32Array | null = null;
function load() {
  if (mat) return;
  ids = Object.keys(V_.items); mat = new Float32Array(ids.length * V_.dims);
  ids.forEach((id, r) => { const b = Buffer.from(V_.items[id].v, 'base64'); for (let c = 0; c < V_.dims; c++) mat![r * V_.dims + c] = ((b[c] << 24) >> 24) / 127; });
}
const cache = new Map<string, { id: string; score: number }[]>();

export const GET: APIRoute = async ({ url }) => {
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 200);
  const k = Math.min(20, Number(url.searchParams.get('k') ?? 12) || 12);
  if (q.length < 2) return Response.json({ q, results: [] });
  load();
  const key = q.toLowerCase();
  let results = cache.get(key);
  if (!results) {
    try {
      const { embedding } = await embed({ model: V_.model, value: q, dimensions: V_.dims });
      const n = Math.hypot(...embedding) || 1; const qv = embedding.map((x) => x / n);
      const scores: { id: string; score: number }[] = [];
      for (let r = 0; r < ids!.length; r++) { let s = 0; const o = r * V_.dims; for (let c = 0; c < V_.dims; c++) s += qv[c] * mat![o + c]; scores.push({ id: ids![r], score: s }); }
      scores.sort((a, b) => b.score - a.score);
      results = scores.slice(0, 20).map((x) => ({ id: x.id, score: Math.round(x.score * 1000) / 1000 }));
      if (cache.size > 500) cache.clear(); cache.set(key, results);
    } catch (e) {
      console.error('semantic search failed', (e as Error).message);
      return Response.json({ q, results: [], error: 'semantic unavailable' }, { status: 200, headers: { 'cache-control': 'no-store' } });
    }
  }
  return Response.json({ q, results: results.slice(0, k) }, { headers: { 'cache-control': 'public, s-maxage=86400, stale-while-revalidate=604800' } });
};
