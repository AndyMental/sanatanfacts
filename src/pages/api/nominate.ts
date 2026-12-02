/** Self-nomination for a community role (Google sign-in). Phone and email are stored privately, never shown publicly. */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { verifyGoogle } from '../../lib/auth';
import { rateLimited, storeReady } from '../../lib/store';
import { ROLES, ROLE_INFO } from '../../lib/roles';
import { createNomination, ownNomination } from '../../lib/nominations';

export const prerender = false;

const Body = z.object({
  credential: z.string().min(100).max(4096),
  roles: z.array(z.enum(ROLES)).min(1).max(ROLES.length).transform((r) => [...new Set(r)]),
  statement: z.string().trim().min(20, 'Please write a few lines about yourself (at least 20 characters).').max(2000),
  languages: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  links: z.array(z.string().trim().url().max(300).refine((u) => /^https?:\/\//i.test(u), 'Links must start with http')).max(5).default([]),
  availability: z.string().trim().max(200).default(''),
  phone: z.string().trim().max(24).regex(/^\+?[0-9 ()-]{7,24}$/, 'Please enter a phone number with country code, e.g. +91 98765 43210').optional().or(z.literal('')),
  website: z.string().max(0).optional().or(z.literal('')).nullable(), // honeypot
});
const json = (status: number, data: unknown) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (!storeReady()) return json(503, { error: 'Nominations are not configured on this deployment yet.' });
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: parsed.error.issues[0]?.message ?? 'Please check the form.', issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  const b = parsed.data;
  if (b.website) return json(200, { ok: true });
  const who = await verifyGoogle(b.credential);
  if (!who) return json(401, { error: 'Google sign-in expired or invalid. Please sign in again.' });
  if (await rateLimited(`nom:${who.contributor}`, 5)) return json(429, { error: 'Too many nominations this hour. Please try again later.' });
  const phone = b.phone ? b.phone.replace(/[^\d+]/g, '') : undefined;
  const r = await createNomination(who, { roles: b.roles, statement: b.statement, languages: b.languages, links: b.links, availability: b.availability, phone });
  if ('error' in r) return json(409, { error: `You already have a nomination waiting for: ${r.roles.map((x) => ROLE_INFO[x].label).join(', ')}. We'll be in touch soon.` });
  return json(201, { nomination: ownNomination(r.nomination) });
};
