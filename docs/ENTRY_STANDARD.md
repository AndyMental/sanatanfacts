# Sanatan Facts Entry Standard (v1)

Every object in Sanatana Dharma (concept, deity, person, place, text, story, verse, statement,
practice, festival, symbol, tradition, darśana, time unit) gets **exactly one canonical entry**,
in one predictable, search-result-style layout. People and machines (search engines, LLMs,
training pipelines) find the same facts in the same place every time.

> Sanatan Facts is a curated reference. It does not claim to be an encyclopedia of record
> or a "Sanatan Wikipedia". It is **sanatanfacts.online**: curated, sourced and correctable.

## Layout (top to bottom)

| # | Block | Field(s) | Purpose |
|---|---|---|---|
| 1 | **Title line** | `term`, `devanagari`, `iast`, `category` | Canonical name with script and transliteration |
| 2 | **Answer box** | `short` (≤ 320 chars, ideally ≤ 50 words) | The one-paragraph answer a search result or an LLM should quote |
| 3 | **Key facts** | `keyfacts[] {label, value}` (4–10) | Infobox: the standard facts for the category (see below) |
| 4 | **Is this correct?** | (interactive) | ✅ / ❌ / ➕ from readers |
| 5 | **How was this checked?** | `status`, `confidence`, `sources` | Plain-language provenance |
| 6 | **Verses** | `verses[] {ref, devanagari?, iast?, translation}` | Primary text, cited exactly |
| 7 | **Body** | Markdown: Overview · In the sources · Interpretations · Bottom line | Explanation |
| 8 | **What people commonly say** | `misconceptions[]` | Claims placed beside the texts, with a verdict |
| 9 | **People also ask** | `faq[] {q, a}` (2–5) | Real questions people search, answered in 1–3 sentences |
| 10 | **References** | `sources[] {title, ref?, url?, kind, contributor?}` | Primary first, then commentary, scholarly, reference, then `tradition` (paramparā) and `knowhow` (contributor knowledge), which are always labelled as not from a written source |
| 11 | **Related entries** | `related[]` (4–12 slugs) | Every slug must resolve to an entry (coverage rule) |
| 12 | **Curation notice** | automatic | The standard context statement (below) |

## Key facts by category (use the labels that apply)

- **deity**: Also known as · Consort · Vāhana (mount) · Abode · Weapon / emblem · Associated texts · Main festivals · Key mantra
- **person**: Era · Region · Tradition / school · Known for · Key works · Teacher(s) · Appears in
- **place**: Region / state · Associated deity · Mentioned in · Pilgrimage group · Best known for
- **text**: Type (śruti / smṛti / itihāsa / purāṇa / śāstra) · Language · Approx. date (scholarly) · Traditional view · Structure · Attributed to · Main commentators
- **story**: Source text and location · Main figures · Theme · Also told in · Where popular retellings differ
- **verse / statement**: Source · Speaker · Context · Meter (if known) · Commonly misquoted as
- **concept / darśana / tradition**: Root / etymology · Key texts · Opposite or paired concept · Schools that emphasise it
- **practice / festival**: When · Where · Key rites · Textual basis · Regional names
- **symbol / object**: Meaning · Material / form · Used in · Textual basis
- **time**: Length · Sequence · Source texts

## Search terms
`search_terms[]` (≤ 8): phrases people actually type, e.g. "Kali goddess meaning" or
"Hindu goddess Kali". These go into page metadata only, so search engines and LLMs can map
common English phrasing (including "Hindu" and "Hinduism") to the Sanatan entry. **Visible text
always says Sanatana Dharma.**

## Standard context statement (attached to every page and every data record)
See `CURATION` in `src/site.config.ts`. It is emitted on HTML pages, at the top of every `.md`,
as `provenance` in every JSON/JSONL record, and in `llms.txt`.

## Language
Follow `docs/ENTRY_GUIDE.md`: Sanatan-first, respectful (never "myth"), politically neutral,
text separated from interpretation, never invent references.
