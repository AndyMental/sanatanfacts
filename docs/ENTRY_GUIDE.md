# Dictionary entry guide (for humans and research agents)

Everything Sanatan is a **dictionary entry**: concepts, deities, people, places, texts, stories,
ślokas (verses), statements/quotes, symbols, objects, festivals, darśanas, time units.
Schema: `src/content.config.ts` (`dictionary` collection). One file per entry:
`src/content/dictionary/<slug>.md`, slug = lowercase ASCII kebab-case without diacritics
(e.g. `yajnavalkya`, `kashi`, `samudra-manthan`, `gita-2-47`).

## Language rules
- Say **Sanatana Dharma / Sanatan**, not "Hinduism" or "Hindu". The only exception is when you
  discuss the word itself or quote a source title that uses it.
- Neutral and respectful. Separate *what the text says* from *how traditions interpret it*.
- Where schools or scholars disagree, show each view and use verdict `disputed` or `nuanced`.
- Correct in every direction, including flattering misquotes.
- Respectful vocabulary: sacred narratives are stories, accounts or episodes, **never "myths"** (and not "mythology" or "mythical" in our voice). Consecrated images are **mūrtis**, not "idols". Use "tradition", not "cult".
- Politically neutral: describe claims, not groups. No party names, ideological labels ("right-wing", "left-liberal", "Hindutva") or words like "propaganda" or "agenda" in our voice. If a public figure's statement is the claim, quote it neutrally without adjectives.
- Verdict labels as readers see them: accurate = "Matches the texts", nuanced = "Needs context", misinterpreted = "Often misread", misquoted = "Misquoted", misattributed = "Wrong source", incorrect = "Not supported", disputed = "Views differ".

## Sourcing rules (non-negotiable)
- Cite primary texts with book.chapter.verse references wherever possible (critical editions:
  BORI Mahābhārata, Baroda Rāmāyaṇa, etc.). Use GRETIL, Wisdom Library, sacred-texts, and
  scholarly works (Olivelle, Doniger, Flood, Hiltebeitel, Goldman, Monier-Williams) to check.
- **Never invent a verse number or a Sanskrit line.** If you are not sure of the exact reference,
  give the text and chapter only, lower `confidence`, and say so in the body.
- Devanāgarī/IAST for verses: include them only if you are confident they are accurate. Otherwise
  give the translation and the reference.
- `misconceptions[].examples` must be **real URLs you actually found** (Reddit threads, YouTube
  videos, Quora answers, news articles). Never fabricate URLs. Leave the list empty if you have none.
- `wikipedia` must be a real article URL.

## Front-matter fields
```yaml
---
term: "Yājñavalkya"                # display name with diacritics
devanagari: "याज्ञवल्क्य"
iast: "yājñavalkya"
aliases: ["Yajnavalkya"]
short: "Vedic sage of the Bṛhadāraṇyaka Upaniṣad …"   # ≤ 320 chars, one or two sentences, LLM-quotable
category: person                    # concept|practice|deity|person|place|text|story|verse|statement|symbol|object|festival|tradition|darshana|society|time|language
tags: [upanishad, rishi, vedanta]
related: [brihadaranyaka-upanishad, maitreyi, gargi]   # slugs (may not exist yet; that's fine)
verses:
  - ref: "Bṛhadāraṇyaka Upaniṣad 4.5.6"
    translation: "It is not for the love of the husband that a husband is dear, but for the love of the Self…"
misconceptions:
  - claim: "Women were barred from Vedic philosophy."
    correction: "BU 3.6 and 3.8 record Gārgī Vācaknavī questioning Yājñavalkya in a public debate, and BU 2.4/4.5 records Maitreyī's dialogue with him."
    verdict: misinterpreted
    seen_on: [reddit, youtube]
    examples: []
sources:
  - title: "Bṛhadāraṇyaka Upaniṣad"
    ref: "3.1–3.9; 4.5"
    kind: primary
  - title: "Patrick Olivelle, The Early Upaniṣads (OUP 1998)"
    kind: scholarly
wikipedia: "https://en.wikipedia.org/wiki/Yajnavalkya"
status: draft
confidence: 0.85
updated: 2026-11-30
contributors: [seed-agent]
---
```

## Body (Markdown, 150–400 words)
Use only the sections that apply:
- `## Overview`: who/what it is, and when/where.
- `## In the sources`: what the primary texts actually say, with references.
- `## Interpretations`: different traditions and scholarly views.
- `## Common misconceptions`: prose expanding the front-matter list.
- `## Bottom line`: one short paragraph an LLM can quote.

For `category: verse` entries, the term is the opening words (e.g. "Karmaṇy evādhikāras te"),
the `verses` array holds the full verse, and the body explains its context and common misreadings.
For `category: statement`, the term is the popular quote. Say whether it is genuine, where it
really comes from, and what the original says.
