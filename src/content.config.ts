import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const source = z.object({
  title: z.string(),
  ref: z.string().optional(), // e.g. "3.9.1–2"
  url: z.string().url().optional(),
  kind: z.enum(['primary', 'commentary', 'scholarly', 'reference', 'tradition', 'knowhow']).default('primary'),
  // tradition = guru-paramparā / family / regional practice; knowhow = a contributor's personal knowledge, not from a written source
  contributor: z.string().optional(),
});

const facts = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/facts' }),
  schema: z.object({
    title: z.string(),
    claim: z.string(),
    verdict: z.enum(['accurate', 'nuanced', 'misinterpreted', 'misquoted', 'misattributed', 'incorrect', 'disputed']),
    summary: z.string().max(400),
    category: z.enum(['scripture', 'philosophy', 'society', 'symbols', 'practice', 'history', 'language']),
    tags: z.array(z.string()).default([]),
    sources: z.array(source).min(1),
    wikipedia: z.string().url().optional(),
    terms: z.array(z.string()).default([]),
    status: z.enum(['draft', 'reviewed', 'verified']).default('draft'),
    confidence: z.number().min(0).max(1),
    created: z.coerce.date(),
    updated: z.coerce.date(),
    contributors: z.array(z.string()).default([]),
  }),
});

const verse = z.object({
  ref: z.string(),                 // "Bhagavad Gītā 2.47"
  devanagari: z.string().optional(),
  iast: z.string().optional(),
  translation: z.string(),
});

const misconception = z.object({
  claim: z.string(),               // what circulates
  correction: z.string(),          // what the sources say
  verdict: z.enum(['accurate', 'nuanced', 'misinterpreted', 'misquoted', 'misattributed', 'incorrect', 'disputed']),
  seen_on: z.array(z.enum(['reddit', 'youtube', 'instagram', 'x', 'facebook', 'whatsapp', 'quora', 'news', 'textbook', 'film-tv', 'academia', 'other'])).default([]),
  examples: z.array(z.string().url()).default([]), // links to where it was seen
});

/** Everything Sanatan is a dictionary entry: concepts, people, places, texts, stories, ślokas, statements… */
const dictionary = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/dictionary' }),
  schema: z.object({
    term: z.string(),
    devanagari: z.string().optional(),
    iast: z.string().optional(),
    aliases: z.array(z.string()).default([]),
    short: z.string().max(320),
    category: z.enum([
      'concept', 'practice', 'deity', 'person', 'place', 'text', 'story', 'verse', 'statement',
      'symbol', 'object', 'festival', 'tradition', 'darshana', 'society', 'time', 'language',
    ]),
    tags: z.array(z.string()).default([]),
    related: z.array(z.string()).default([]),
    keyfacts: z.array(z.object({ label: z.string().max(40), value: z.string().max(300) })).max(12).default([]),
    faq: z.array(z.object({ q: z.string().max(200), a: z.string().max(700) })).max(8).default([]),
    search_terms: z.array(z.string().max(80)).max(10).default([]),
    verses: z.array(verse).default([]),
    misconceptions: z.array(misconception).default([]),
    sources: z.array(source).default([]),
    wikipedia: z.string().url().optional(),
    status: z.enum(['draft', 'reviewed', 'verified']).default('draft'),
    confidence: z.number().min(0).max(1).optional(),
    updated: z.coerce.date(),
    contributors: z.array(z.string()).default([]),
  }),
});

export const collections = { facts, dictionary };
