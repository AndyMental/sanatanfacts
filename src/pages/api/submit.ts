/** Web submissions (Google sign-in). Stored in Redis; no GitHub account needed by anyone. */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { whoFrom } from '../../lib/auth';
import { addSubmission, rateLimited, storeReady, KINDS } from '../../lib/store';
import { nextModerator, checkDuplicates, tell } from '../../lib/flow';
import { FileRefs, ownFiles, HttpUrl } from '../../lib/files';

export const prerender = false;

const Body = z.object({
  target: z.string().regex(/^(new|(facts|dictionary)\/[a-z0-9-]{1,80})$/),
  kind: z.enum(KINDS),
  text: z.string().trim().max(5000),
  links: z.array(HttpUrl).max(5).default([]),
  fields: z.record(z.string().regex(/^[a-z_]{1,20}$/), z.string().max(500)).refine((o) => Object.keys(o).length <= 12).default({}),
  files: FileRefs('subs').default([]),
  website: z.string().max(0).optional().or(z.literal('')).nullable(), // honeypot
});
const json = (status: number, data: unknown) => Response.json(data, { status });

export const POST: APIRoute = async ({ request }) => {
  if (!storeReady()) return json(503, { error: 'Submissions are not configured on this deployment yet.' });
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: 'Invalid submission', issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  const b = parsed.data;
  if (b.website) return json(200, { id: 'ok' });
  if (b.kind !== 'endorse' && b.text.length < 10) return json(400, { error: 'Please write at least a sentence.' });
  if (b.kind === 'endorse' && !b.text) b.text = 'Confirmed as correct.';
  if (b.kind !== 'endorse' && b.kind !== 'sighting') {
    const basis = b.fields.basis ?? 'unstated';
    if (!['primary', 'commentary', 'scholarly', 'reference', 'tradition', 'knowhow'].includes(basis)) b.fields.basis = 'knowhow';
    if (basis === 'primary' && !b.fields.reference && b.links.length === 0) return json(400, { error: 'Please name the book, chapter or verse (or paste a link). If it comes from a teacher or your own knowledge, choose that option.' });
  }
  const who = await whoFrom(request);
  if (!who) return json(401, { error: 'Your sign-in has expired. Please sign in again.' });
  if (await rateLimited(who.contributor)) return json(429, { error: 'Too many submissions this hour. Please try again later.' });
  if (!ownFiles(b.files, 'subs', who.contributor)) return json(400, { error: 'Please attach the pictures again.' });
  const moderator = await nextModerator().catch(() => undefined);
  const sub = await addSubmission({ channel: 'web', contributor: who.contributor, name: who.name, avatar: who.avatar, target: b.target, kind: b.kind, text: b.text, links: b.links, fields: b.fields, files: b.files, ...(moderator ? { moderator } : {}) });
  if (sub.spam?.level === 'spam') return json(201, { id: sub.id, url: '/me#posts', possibleDuplicates: 0 }); // held for a moderator; no email
  const dups = await checkDuplicates(sub).catch(() => []);
  await tell.received(sub).catch(() => {});
  return json(201, { id: sub.id, url: '/me#posts', possibleDuplicates: dups.length });
};
