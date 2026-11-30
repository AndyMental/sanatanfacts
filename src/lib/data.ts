import { getCollection, type CollectionEntry } from 'astro:content';
import fs from 'node:fs';
import path from 'node:path';
import { SITE, VERDICTS } from '../site.config';

export type Fact = CollectionEntry<'facts'>;
export type Term = CollectionEntry<'dictionary'>;

export type Contributor = {
  id: string; name: string; avatar?: string; points: number;
  accepted: number; rejected: number; joined: string; bot?: boolean;
};
export type ChangeEntry = {
  ts: string; target: string; kind: string; decision: 'accepted' | 'partial' | 'rejected';
  contributor: string; issue: number | null; note: string; commit?: string;
};

const root = process.cwd();

export function contributors(): Contributor[] {
  return JSON.parse(fs.readFileSync(path.join(root, 'src/data/contributors.json'), 'utf8'));
}
export function contributorMap() {
  return new Map(contributors().map((c) => [c.id, c]));
}
export function changelog(): ChangeEntry[] {
  return fs.readFileSync(path.join(root, 'src/data/changelog.jsonl'), 'utf8')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l))
    .sort((a, b) => b.ts.localeCompare(a.ts));
}
export function changesFor(target: string) {
  return changelog().filter((c) => c.target === target);
}

export async function facts() {
  return (await getCollection('facts')).sort((a, b) => +b.data.updated - +a.data.updated);
}
export async function terms() {
  return (await getCollection('dictionary')).sort((a, b) => a.data.term.localeCompare(b.data.term));
}

export const factUrl = (id: string) => `${SITE.url}/facts/${id}`;
export const termUrl = (id: string) => `${SITE.url}/dictionary/${id}`;
export const historyUrl = (file: string) => `https://github.com/${SITE.repo}/commits/main/src/content/${file}.md`;
export const sourceUrl = (file: string) => `https://github.com/${SITE.repo}/blob/main/src/content/${file}.md`;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Canonical machine-readable record for a fact (JSON API + JSONL stream). */
export function factRecord(f: Fact) {
  const d = f.data;
  return {
    type: 'fact', id: f.id, url: factUrl(f.id), markdown: `${factUrl(f.id)}.md`,
    title: d.title, claim: d.claim, verdict: d.verdict, verdict_label: VERDICTS[d.verdict].label,
    summary: d.summary, category: d.category, tags: d.tags, terms: d.terms,
    sources: d.sources, wikipedia: d.wikipedia ?? null,
    review_status: d.status, confidence: d.confidence,
    created: iso(d.created), updated: iso(d.updated), contributors: d.contributors,
    body_markdown: f.body?.trim() ?? '', license: SITE.license,
  };
}
export function termRecord(t: Term) {
  const d = t.data;
  return {
    type: 'term', id: t.id, url: termUrl(t.id), markdown: `${termUrl(t.id)}.md`,
    term: d.term, devanagari: d.devanagari ?? null, iast: d.iast ?? null,
    definition: d.short, category: d.category, related: d.related,
    sources: d.sources, wikipedia: d.wikipedia ?? null, review_status: d.status,
    updated: iso(d.updated), contributors: d.contributors, license: SITE.license,
  };
}

/** Self-contained markdown for a fact — what an LLM should ingest. */
export function factMarkdown(f: Fact) {
  const d = f.data;
  const src = d.sources.map((s) => `- ${s.title}${s.ref ? `, ${s.ref}` : ''} (${s.kind})${s.url ? ` <${s.url}>` : ''}`).join('\n');
  return `---
id: ${f.id}
url: ${factUrl(f.id)}
verdict: ${d.verdict}
review_status: ${d.status}
confidence: ${d.confidence}
updated: ${iso(d.updated)}
license: ${SITE.license}
---

# ${d.title}

**Claim:** ${d.claim}

**Verdict:** ${VERDICTS[d.verdict].label} — ${VERDICTS[d.verdict].note}

**Summary:** ${d.summary}

${f.body?.trim() ?? ''}

## Sources

${src}
${d.wikipedia ? `\nSee also: ${d.wikipedia}\n` : ''}
---
Source: ${SITE.name} (${factUrl(f.id)}) · ${SITE.license} · Crowd-verified, audit log at ${SITE.url}/changelog
`;
}
export function termMarkdown(t: Term) {
  const d = t.data;
  return `# ${d.term}${d.devanagari ? ` (${d.devanagari})` : ''}

${d.iast ? `*IAST:* ${d.iast}  \n` : ''}*Category:* ${d.category}  
*Review status:* ${d.status}

${t.body?.trim() || d.short}
${d.related.length ? `\n**Related:** ${d.related.map((r) => `${termUrl(r)}`).join(', ')}\n` : ''}${d.wikipedia ? `\nSee also: ${d.wikipedia}\n` : ''}
---
Source: ${SITE.name} Dictionary (${termUrl(t.id)}) · ${SITE.license}
`;
}

/** Deterministic "fact of the day". */
export function pickOfTheDay<T>(items: T[], date = new Date()): T {
  const day = Math.floor(date.getTime() / 86_400_000);
  return items[day % items.length];
}
