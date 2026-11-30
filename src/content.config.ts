import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const source = z.object({
  title: z.string(),
  ref: z.string().optional(), // e.g. "3.9.1–2"
  url: z.string().url().optional(),
  kind: z.enum(['primary', 'commentary', 'scholarly', 'reference']).default('primary'),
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

const dictionary = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/dictionary' }),
  schema: z.object({
    term: z.string(),
    devanagari: z.string().optional(),
    iast: z.string().optional(),
    short: z.string().max(240),
    category: z.enum(['concept', 'text', 'practice', 'deity', 'symbol', 'tradition', 'society', 'time']),
    related: z.array(z.string()).default([]),
    sources: z.array(source).default([]),
    wikipedia: z.string().url().optional(),
    status: z.enum(['draft', 'reviewed', 'verified']).default('draft'),
    updated: z.coerce.date(),
    contributors: z.array(z.string()).default([]),
  }),
});

export const collections = { facts, dictionary };
