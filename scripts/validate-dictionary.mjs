// Fast, build-free validator for dictionary entries. Safe to run concurrently.
// Usage: node scripts/validate-dictionary.mjs [file ...]   (no args = all entries)
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';

const dir = 'src/content/dictionary';
const verdicts = ['accurate', 'nuanced', 'misinterpreted', 'misquoted', 'misattributed', 'incorrect', 'disputed'];
const source = z.object({ title: z.string(), ref: z.string().optional(), url: z.string().url().optional(), kind: z.enum(['primary', 'commentary', 'scholarly', 'reference', 'tradition', 'knowhow']).optional(), contributor: z.string().optional() }).strict();
const schema = z.object({
  term: z.string().min(1), devanagari: z.string().optional(), iast: z.string().optional(),
  aliases: z.array(z.string()).optional(), short: z.string().min(20).max(320),
  category: z.enum(['concept', 'practice', 'deity', 'person', 'place', 'text', 'story', 'verse', 'statement', 'symbol', 'object', 'festival', 'tradition', 'darshana', 'society', 'time', 'language']),
  tags: z.array(z.string()).optional(), related: z.array(z.string().regex(/^[a-z0-9-]+$/)).optional(),
  keyfacts: z.array(z.object({ label: z.string().max(40), value: z.string().min(1).max(300) }).strict()).max(12).optional(),
  faq: z.array(z.object({ q: z.string().min(5).max(200), a: z.string().min(10).max(700) }).strict()).max(8).optional(),
  search_terms: z.array(z.string().max(80)).max(10).optional(),
  verses: z.array(z.object({ ref: z.string(), devanagari: z.string().optional(), iast: z.string().optional(), translation: z.string() }).strict()).optional(),
  misconceptions: z.array(z.object({ claim: z.string(), correction: z.string(), verdict: z.enum(verdicts),
    seen_on: z.array(z.enum(['reddit', 'youtube', 'instagram', 'x', 'facebook', 'whatsapp', 'quora', 'news', 'textbook', 'film-tv', 'academia', 'other'])).optional(),
    examples: z.array(z.string().url()).optional() }).strict()).optional(),
  sources: z.array(source).optional(), wikipedia: z.string().url().optional(),
  status: z.enum(['draft', 'reviewed', 'verified']).optional(), confidence: z.number().min(0).max(1).optional(),
  updated: z.union([z.string(), z.date()]), contributors: z.array(z.string()).optional(),
}).strict();

const STD = process.argv.includes('--standard');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const files = args.length ? args : fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => path.join(dir, f));
let bad = 0;
for (const f of files) {
  const slug = path.basename(f, '.md');
  const errs = [];
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) errs.push('slug must be lowercase ascii kebab-case');
  const src = fs.readFileSync(f, 'utf8');
  const m = src.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) errs.push('missing front-matter');
  else {
    try {
      const r = schema.safeParse(parse(m[1]));
      if (!r.success) errs.push(...r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
      else if (STD) {
        const d = r.data;
        if ((d.keyfacts ?? []).length < 4) errs.push('standard: needs ≥4 keyfacts');
        if ((d.faq ?? []).length < 2) errs.push('standard: needs ≥2 faq');
        if ((d.related ?? []).length < 4) errs.push('standard: needs ≥4 related');
        if ((d.sources ?? []).length < 1) errs.push('standard: needs ≥1 source');
      }
      if (/\bHinduism\b/.test((m[1].replace(/^search_terms:[\s\S]*?(?=^\w)/m, '').replace(/^\s*- title: .*$/gm, '') + m[2]).replace(/https?:\/\/\S+/g, "")) && !/word|term|etymolog|Persian/i.test(m[2])) errs.push('uses "Hinduism" (prefer Sanatana Dharma)');
    } catch (e) { errs.push('YAML: ' + e.message.split('\n')[0]); }
  }
  if (errs.length) { bad++; console.log(`✗ ${f}\n  - ${errs.join('\n  - ')}`); }
}
console.log(`${files.length - bad}/${files.length} valid`);
process.exit(bad ? 1 : 0);
