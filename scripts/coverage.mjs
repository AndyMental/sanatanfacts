// Coverage report: every slug referenced in `related` / `terms` must have its own entry.
// Usage: node scripts/coverage.mjs [--write path]  → prints missing slugs ranked by references
import fs from 'node:fs'; import path from 'node:path'; import { parse } from 'yaml';
const fm = (f) => parse(fs.readFileSync(f, 'utf8').split(/^---$/m)[1]);
const D = 'src/content/dictionary', F = 'src/content/facts';
const have = new Set(fs.readdirSync(D).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)));
const refs = new Map(); const by = new Map(); const cats = {};
const add = (r, from) => { refs.set(r, (refs.get(r) ?? 0) + 1); (by.get(r) ?? by.set(r, []).get(r)).push(from); };
for (const f of fs.readdirSync(D).filter((f) => f.endsWith('.md'))) { const m = fm(path.join(D, f)); cats[m.category] = (cats[m.category] ?? 0) + 1; for (const r of m.related ?? []) add(r, f.slice(0, -3)); }
for (const f of fs.readdirSync(F).filter((f) => f.endsWith('.md'))) for (const r of fm(path.join(F, f)).terms ?? []) add(r, `facts/${f.slice(0, -3)}`);
const factIds = new Set(fs.readdirSync(F).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)));
const missing = [...refs].filter(([k]) => !have.has(k) && !factIds.has(k)).sort((a, b) => b[1] - a[1]);
console.log(`entries ${have.size} · referenced ${refs.size} · missing ${missing.length}`); console.log(JSON.stringify(cats));
const out = process.argv[process.argv.indexOf('--write') + 1];
if (process.argv.includes('--write')) fs.writeFileSync(out, missing.map(([k, n]) => `${k}\t${n}\t${by.get(k).slice(0, 4).join(',')}`).join('\n'));
else console.log(missing.slice(0, 80).map(([k, n]) => `${k}(${n})`).join(' '));
