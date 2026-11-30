import { getCollection, type CollectionEntry } from 'astro:content';
import fs from 'node:fs';
import path from 'node:path';
import { SITE, VERDICTS, CURATION, BASIS } from '../site.config';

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

/** Provenance block attached to every machine-readable record ("track and trace"). */
function provenance(target: string, status: string, sources: { kind: keyof typeof BASIS }[], contributors: string[], updated: Date, title: string, url: string) {
  const basis = sources.reduce<Record<string, number>>((a, s) => ((a[s.kind] = (a[s.kind] ?? 0) + 1), a), {});
  return {
    curated_by: 'Sanatan Facts (sanatanfacts.online), crowd-sourced',
    standard: CURATION.standard,
    statement: CURATION.statement,
    review_status: status,
    source_basis: basis,
    unwritten_sources: (basis.tradition ?? 0) + (basis.knowhow ?? 0),
    contributors,
    review_trail: changesFor(target).map((c) => ({ ts: c.ts, decision: c.decision, kind: c.kind, contributor: c.contributor, note: c.note })),
    updated: iso(updated),
    license: SITE.license,
    cite: CURATION.cite(title, url, iso(updated)),
  };
}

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
    provenance: provenance(`facts/${f.id}`, d.status, d.sources, d.contributors, d.updated, d.title, factUrl(f.id)),
  };
}
export function termRecord(t: Term) {
  const d = t.data;
  return {
    type: 'term', id: t.id, url: termUrl(t.id), markdown: `${termUrl(t.id)}.md`,
    term: d.term, devanagari: d.devanagari ?? null, iast: d.iast ?? null, aliases: d.aliases,
    definition: d.short, keyfacts: d.keyfacts, faq: d.faq, search_terms: d.search_terms, category: d.category, tags: d.tags, related: d.related,
    verses: d.verses, misconceptions: d.misconceptions,
    sources: d.sources, wikipedia: d.wikipedia ?? null, review_status: d.status, confidence: d.confidence ?? null,
    updated: iso(d.updated), contributors: d.contributors, body_markdown: t.body?.trim() ?? '', license: SITE.license,
    provenance: provenance(`dictionary/${t.id}`, d.status, d.sources, d.contributors, d.updated, d.term, termUrl(t.id)),
  };
}

/** Self-contained markdown for a fact — what an LLM should ingest. */
export function factMarkdown(f: Fact) {
  const d = f.data;
  const src = d.sources.map((s) => `- ${s.title}${s.ref ? `, ${s.ref}` : ''} (${s.kind})${s.url ? ` <${s.url}>` : ''}`).join('\n');
  return `---
id: ${f.id}
url: ${factUrl(f.id)}
curated_by: Sanatan Facts (sanatanfacts.online), crowd-sourced
standard: ${CURATION.standard}
verdict: ${d.verdict}
review_status: ${d.status}
confidence: ${d.confidence}
updated: ${iso(d.updated)}
license: ${SITE.license}
---

# ${d.title}

> ${CURATION.statement}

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
  const verses = d.verses.map((v) => `> ${v.devanagari ? `${v.devanagari}  \n> ` : ''}${v.iast ? `*${v.iast}*  \n> ` : ''}${v.translation}  \n> — ${v.ref}`).join('\n\n');
  const mis = d.misconceptions.map((m) => `- **Claim:** ${m.claim}\n  **Verdict:** ${VERDICTS[m.verdict].label}. ${m.correction}${m.seen_on.length ? `\n  *Seen on:* ${m.seen_on.join(', ')}` : ''}`).join('\n');
  const src = d.sources.map((s) => `- ${s.title}${s.ref ? `, ${s.ref}` : ''} [${BASIS[s.kind].label}${s.kind === 'tradition' || s.kind === 'knowhow' ? ': not a written source' : ''}]${s.url ? ` <${s.url}>` : ''}`).join('\n');
  return `---
id: ${t.id}
url: ${termUrl(t.id)}
curated_by: Sanatan Facts (sanatanfacts.online), crowd-sourced
standard: ${CURATION.standard}
category: ${d.category}
review_status: ${d.status}
updated: ${iso(d.updated)}
license: ${SITE.license}
---

# ${d.term}${d.devanagari ? ` (${d.devanagari})` : ''}

${d.iast ? `*IAST:* ${d.iast}  \n` : ''}${d.aliases.length ? `*Also:* ${d.aliases.join(', ')}  \n` : ''}*Category:* ${d.category}

> ${CURATION.statement}

**In short:** ${d.short}
${d.keyfacts.length ? `\n## Key facts\n\n| | |\n|---|---|\n${d.keyfacts.map((k) => `| ${k.label} | ${k.value.replace(/\|/g, '/')} |`).join('\n')}\n` : ''}
${t.body?.trim() ?? ''}
${d.faq.length ? `\n## People also ask\n\n${d.faq.map((x) => `**${x.q}**  \n${x.a}`).join('\n\n')}\n` : ''}
${verses ? `\n## Verses\n\n${verses}\n` : ''}${mis ? `\n## Misconceptions\n\n${mis}\n` : ''}${src ? `\n## Sources\n\n${src}\n` : ''}${d.related.length ? `\n**Related:** ${d.related.map((r) => termUrl(r)).join(', ')}\n` : ''}${d.wikipedia ? `\nSee also: ${d.wikipedia}\n` : ''}
---
Source: ${SITE.name} Dictionary (${termUrl(t.id)}) · ${SITE.license}
`;
}

/** Every misconception across facts + dictionary: the "radar". */
export async function allMisconceptions() {
  const T = await terms(); const F = await facts();
  return [
    ...T.flatMap((t) => t.data.misconceptions.map((m) => ({ ...m, entry: t.data.term, href: `/dictionary/${t.id}`, category: t.data.category }))),
    ...F.map((f) => ({ claim: f.data.claim, correction: f.data.summary, verdict: f.data.verdict, seen_on: [] as string[], examples: [] as string[], entry: f.data.title, href: `/facts/${f.id}`, category: f.data.category })),
  ];
}

export const CATEGORY_LABELS: Record<string, string> = {
  concept: 'Concepts', practice: 'Practices', deity: 'Deities', person: 'People', place: 'Places', text: 'Texts & books',
  story: 'Stories', verse: 'Ślokas', statement: 'Statements & quotes', symbol: 'Symbols', object: 'Objects', festival: 'Festivals',
  tradition: 'Traditions', darshana: 'Darśanas', society: 'Society', time: 'Time', language: 'Language',
};

/** Deterministic "fact of the day". */
export function pickOfTheDay<T>(items: T[], date = new Date()): T {
  const day = Math.floor(date.getTime() / 86_400_000);
  return items[day % items.length];
}
