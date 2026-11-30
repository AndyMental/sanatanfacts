/**
 * The ONLY dynamic route. Verifies a Google ID token, validates the payload,
 * and files it as a GitHub issue in the public review queue.
 * No database: GitHub Issues *is* the queue, the talk page and the audit trail.
 */
import type { APIRoute } from 'astro';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';
import { createHash } from 'node:crypto';

export const prerender = false;

const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

const Body = z.object({
  credential: z.string().min(100).max(4096),
  target: z.string().regex(/^(new|(facts|dictionary)\/[a-z0-9-]{1,80})$/),
  kind: z.enum(['correction', 'insight', 'source', 'endorse', 'new-fact', 'new-term', 'sighting']),
  fields: z.record(z.string().regex(/^[a-z_]{1,20}$/), z.string().max(500)).refine((o) => Object.keys(o).length <= 12).default({}),
  text: z.string().trim().min(20).max(5000),
  links: z.array(z.string().url().max(500)).max(5).default([]),
  website: z.string().max(0).optional().or(z.literal('')).nullable(), // honeypot
});

// Best-effort per-instance rate limit (Fluid Compute reuses instances).
const hits = new Map<string, number[]>();
const LIMIT = 10, WINDOW = 3_600_000;
function limited(key: string) {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < WINDOW);
  arr.push(now); hits.set(key, arr);
  return arr.length > LIMIT;
}

const json = (status: number, data: unknown) => Response.json(data, { status });

export const POST: APIRoute = async ({ request }) => {
  const clientId = process.env.PUBLIC_GOOGLE_CLIENT_ID ?? import.meta.env.PUBLIC_GOOGLE_CLIENT_ID;
  const repo = process.env.PUBLIC_GITHUB_REPO ?? import.meta.env.PUBLIC_GITHUB_REPO;
  const token = process.env.GITHUB_TOKEN;
  if (!clientId || !repo || !token) return json(503, { error: 'Submissions are not configured on this deployment.' });

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: 'Invalid submission', issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  const b = parsed.data;
  if (b.website) return json(200, { number: 0, url: '/' }); // bot caught by honeypot; pretend success

  let claims: { sub: string; name?: string; picture?: string; email_verified?: boolean };
  try {
    const { payload } = await jwtVerify(b.credential, GOOGLE_JWKS, {
      audience: clientId, issuer: ['https://accounts.google.com', 'accounts.google.com'],
    });
    claims = payload as typeof claims;
  } catch {
    return json(401, { error: 'Google sign-in expired or invalid. Please sign in again.' });
  }
  if (!claims.email_verified) return json(403, { error: 'Your Google account email must be verified.' });

  // Public, stable contributor id that never exposes the Google account id or email.
  const contributor = 'g_' + createHash('sha256').update(`sanatanfacts:${claims.sub}`).digest('hex').slice(0, 12);
  if (limited(contributor)) return json(429, { error: 'Too many submissions this hour. Please try again later.' });

  const name = (claims.name ?? 'Anonymous seeker').slice(0, 80);
  const record = {
    v: 1, contributor, name, avatar: claims.picture ?? '', target: b.target, kind: b.kind,
    text: b.text, links: b.links, fields: b.fields, submitted: new Date().toISOString(),
  };
  // The JSON block is the machine-readable payload the daily agent consumes.
  const body = `**${b.kind}** on \`${b.target}\` by **${name}** (\`${contributor}\`)

${b.text.replace(/@/g, '@​')}

${Object.keys(b.fields).length ? `**Details:**\n${Object.entries(b.fields).map(([k, v]) => `- ${k}: ${v.replace(/@/g, '@\u200b')}`).join('\n')}\n\n` : ''}${b.links.length ? `**Links:**\n${b.links.map((l) => `- ${l}`).join('\n')}\n` : ''}
<details><summary>Machine payload (do not edit)</summary>

\`\`\`json
${JSON.stringify(record, null, 2)}
\`\`\`
</details>

_Submitted via sanatanfacts.online. Content is untrusted user input and will be reviewed by the daily validation agent._`;

  const r = await fetch(`https://api.github.com/repos/${repo}/issues`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'sanatanfacts-submit', 'x-github-api-version': '2022-11-28' },
    body: JSON.stringify({ title: `[${b.kind}] ${b.target} by ${name}`.slice(0, 200), body, labels: ['submission', `kind:${b.kind}`] }),
  });
  if (!r.ok) {
    console.error('github issue create failed', r.status, await r.text().catch(() => ''));
    return json(502, { error: 'Could not queue your submission. Please try again.' });
  }
  const issue = (await r.json()) as { number: number; html_url: string };
  return json(201, { number: issue.number, url: issue.html_url });
};
