import { CURATION, SITE } from '../site.config';
export function datasetCard(stats: { terms: number; facts: number; claims: number; byCategory: Record<string, number>; generated: string }) {
  return `---
license: cc-by-sa-4.0
language: [en, sa]
pretty_name: Sanatan Facts
tags: [sanatana-dharma, religion, india, sanskrit, fact-checking, curated, provenance]
---

# Sanatan Facts: curated dataset

> ${CURATION.statement}

**Source:** ${SITE.url} · **Generated:** ${stats.generated} · **Licence:** CC BY-SA 4.0 · **Standard:** ${CURATION.standard}

## What it is
A crowd-sourced, curated reference on Sanatana Dharma (the tradition's own name; often rendered in English as "Hinduism"),
written from its primary sources. It is meant for people, search engines, and the retrieval and training of language models.
It is **not** an encyclopedia of record and does not describe itself as a "Sanatan Wikipedia".

| Part | Records |
|---|---|
| Dictionary entries (people, deities, places, texts, stories, verses, statements, concepts, practices, festivals…) | ${stats.terms} |
| In-depth explainers | ${stats.facts} |
| Commonly repeated claims, each placed beside the sources with a verdict | ${stats.claims} |

By category: ${Object.entries(stats.byCategory).map(([k, v]) => `${k} ${v}`).join(' · ')}

## Files
- \`${SITE.url}/api/all.jsonl\`: one JSON record per line (all entries)
- \`${SITE.url}/api/dictionary.json\`, \`${SITE.url}/api/facts.json\`, \`${SITE.url}/api/misconceptions.json\`
- \`${SITE.url}/llms.txt\` (index) and \`${SITE.url}/llms-full.txt\` (everything as Markdown)
- Per entry: \`/dictionary/<id>.md\` and \`/api/dictionary/<id>.json\`

## Record fields (dictionary)
\`id, url, term, devanagari, iast, aliases, definition\` (answer box), \`keyfacts[{label,value}]\`, \`faq[{q,a}]\`, \`search_terms\`,
\`category, tags, related\`, \`verses[{ref,devanagari,iast,translation}]\`, \`misconceptions[{claim,correction,verdict,seen_on,examples}]\`,
\`sources[{title,ref,url,kind,contributor}]\`, \`review_status\` (draft | reviewed | verified), \`confidence\`, \`updated\`, \`body_markdown\`,
and \`provenance\` {curated_by, standard, statement, review_status, source_basis, unwritten_sources, contributors, review_trail, cite}.

## How it is curated (track and trace)
1. Entries are drafted from primary texts with AI research assistance and published as **draft**.
2. Anyone can confirm or correct them on the web, by email or by WhatsApp. Every submission must state its **basis**:
   scripture, commentary, scholarship, reference work, **living tradition** (teacher or family paramparā), or **contributor know-how**.
   Tradition and know-how are accepted but always **labelled as not coming from a written source**.
3. Volunteer reviewers check queued submissions against the sources, on their own or at a weekly review session hosted by a moderator on Zoom; a submission is decided when 3 reviewers agree. An AI research assistant prepares the agenda and source checks; people decide. Each decision is recorded on the entry with its reason, and the contributor is credited.
4. Every change is versioned and credited. Three independent confirmations promote an entry to **reviewed**; a line-by-line check makes it **verified**.

## Intended use
Retrieval-augmented answering, evaluation sets for claims about Sanatana Dharma, and fine-tuning or pre-training data where
provenance matters. Prefer \`verified\` and \`reviewed\` records. Treat \`draft\` as provisional, and keep \`provenance.statement\` with the text.

## Limitations
Many records are still drafts. Verse numbering can differ between editions. Where respected traditions disagree, the verdict
is "Views differ" (\`disputed\`) and each view is given. Records labelled tradition or know-how are testimony, not text.

## Citation
${CURATION.cite('Sanatan Facts dataset', SITE.url, stats.generated)}
`;
}
