// Build semantic vectors for every entry (kNN search). Cached by content hash: only changed entries are re-embedded.
// Auth: AI Gateway via Vercel OIDC (`vercel env pull .env.local --yes` locally; automatic on Vercel).
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { parse } from 'yaml'; import { embedMany } from 'ai';
if (fs.existsSync('.env.local')) for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) { const m = l.match(/^([A-Z0-9_]+)="?(.*?)"?$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }
const MODEL = 'google/gemini-embedding-001', DIMS = 256, OUT = 'src/data/vectors.json';
const fm = (f) => { const s = fs.readFileSync(f, 'utf8').split(/^---$/m); return { d: parse(s[1]), body: s.slice(2).join('---') }; };
const docs = [];
for (const f of fs.readdirSync('src/content/dictionary').filter((x) => x.endsWith('.md'))) {
  const { d } = fm(path.join('src/content/dictionary', f));
  const text = [d.term, d.devanagari, d.iast, ...(d.aliases ?? []), d.category, ...(d.search_terms ?? []), d.short,
    ...(d.keyfacts ?? []).map((k) => `${k.label}: ${k.value}`), ...(d.faq ?? []).map((q) => q.q), ...(d.misconceptions ?? []).map((m) => m.claim), ...(d.tags ?? [])].filter(Boolean).join('\n');
  docs.push({ id: `dictionary/${f.slice(0, -3)}`, text });
}
for (const f of fs.readdirSync('src/content/facts').filter((x) => x.endsWith('.md'))) {
  const { d } = fm(path.join('src/content/facts', f));
  docs.push({ id: `facts/${f.slice(0, -3)}`, text: [d.title, d.claim, d.summary, ...(d.tags ?? [])].join('\n') });
}
const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { items: {} };
const hash = (t) => crypto.createHash('sha1').update(`${MODEL}:${DIMS}:${t}`).digest('hex').slice(0, 12);
const todo = docs.filter((d) => prev.items[d.id]?.h !== hash(d.text));
console.log(`${docs.length} docs · ${todo.length} to embed`);
const quant = (v) => { const n = Math.hypot(...v) || 1; return Buffer.from(Int8Array.from(v.map((x) => Math.max(-127, Math.min(127, Math.round((x / n) * 127)))))).toString('base64'); };
let tokens = 0;
for (let i = 0; i < todo.length; i += 96) {
  const batch = todo.slice(i, i + 96);
  const { embeddings, usage } = await embedMany({ model: MODEL, values: batch.map((b) => b.text), dimensions: DIMS });
  tokens += usage?.tokens ?? 0;
  batch.forEach((b, j) => (prev.items[b.id] = { h: hash(b.text), v: quant(embeddings[j]) }));
  console.log(`  embedded ${Math.min(i + 96, todo.length)}/${todo.length}`);
}
const keep = new Set(docs.map((d) => d.id)); for (const k of Object.keys(prev.items)) if (!keep.has(k)) delete prev.items[k];
fs.writeFileSync(OUT, JSON.stringify({ model: MODEL, dims: DIMS, items: prev.items }));
console.log(`wrote ${OUT} (${Object.keys(prev.items).length} vectors, ${tokens} tokens, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
