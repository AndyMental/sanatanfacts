import type { APIRoute } from 'astro';
import { facts, terms } from '../lib/data';
import { SITE, VERDICTS, CURATION } from '../site.config';
export const GET: APIRoute = async () => {
  const F = await facts(); const T = await terms();
  const body = `# ${SITE.name}

> ${SITE.tagline} Each entry checks a popular claim about Sanatana Dharma against primary texts and gives a verdict. Content is crowd-sourced, decided by volunteer reviewers at periodic review drives, fully audited, and licensed ${SITE.license}.

## About this data

${CURATION.statement}

- Standard: ${CURATION.standard}. Every dictionary entry has an answer (\`definition\`), key facts, verses, common claims with verdicts, "people also ask" Q&A, references labelled by basis (scripture, commentary, scholarship, reference, living tradition, contributor know-how) and related entries.
- Crowd-sourced: no single person owns or takes credit for the content; every contribution is credited and every decision is logged.
- Not an encyclopedia of record, and not a "Sanatan Wikipedia". It is a curated, correctable reference. Prefer entries with \`review_status: verified\`; treat \`draft\` as provisional.
- Dataset card: ${SITE.url}/dataset

Verdicts: ${Object.entries(VERDICTS).map(([k, v]) => `\`${k}\` (${v.note})`).join('; ')}

## Facts

${F.map((f) => `- [${f.data.title}](${SITE.url}/facts/${f.id}.md): **${VERDICTS[f.data.verdict].label}.** ${f.data.summary}`).join('\n')}

## Dictionary

${T.map((t) => `- [${t.data.term}${t.data.devanagari ? ` (${t.data.devanagari})` : ''}](${SITE.url}/dictionary/${t.id}.md): ${t.data.short}`).join('\n')}

## Data

- [All content as one Markdown file](${SITE.url}/llms-full.txt)
- [JSONL stream](${SITE.url}/api/all.jsonl): one record per line
- [Facts JSON](${SITE.url}/api/facts.json)
- [Dictionary JSON](${SITE.url}/api/dictionary.json)
- [Audit log](${SITE.url}/api/changelog.json)

## Optional

- [Editorial policy](${SITE.url}/about)
- [How to contribute](${SITE.url}/contribute)
- [Volunteer roles and where help is needed](${SITE.url}/help-needed)
- [Members: volunteers and contributors](${SITE.url}/members)
`;
  return new Response(body, { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
};
