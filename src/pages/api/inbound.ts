/**
 * Resend inbound webhook.
 *  - submit@ / correct@ / facts@sanatanfacts.online → becomes a credited submission (anyone, no account)
 *  - demo-*@sanatanfacts.online (walkthrough people) → kept in the demo inbox (src/lib/demo.ts), not forwarded
 *  - any other @sanatanfacts.online address        → forwarded to the maintainer (FORWARD_TO)
 * Env: RESEND_API_KEY, RESEND_WEBHOOK_SECRET, FORWARD_TO
 */
import type { APIRoute } from 'astro';
import { Resend } from 'resend';
import { isBlocked } from '../../lib/people';
import { nextModerator, checkDuplicates } from '../../lib/flow';
import { addSubmission, contributorId, parseFreeText, rateLimited, storeReady } from '../../lib/store';
import { knownSlugs } from '../../lib/auth';
import { isDemoEmail, storeDemoMail } from '../../lib/demo';

export const prerender = false;
const SUBMIT = /^(submit|correct|corrections|facts|report)@sanatanfacts\.online$/i;
const addr = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();
const displayName = (s: string) => (s.match(/^\s*"?([^"<]+?)"?\s*</)?.[1] ?? addr(s).split('@')[0]).slice(0, 80);

export const POST: APIRoute = async ({ request, url }) => {
  const key = process.env.RESEND_API_KEY, secret = process.env.RESEND_WEBHOOK_SECRET, fwd = process.env.FORWARD_TO;
  if (!key || !secret) return new Response('inbound not configured', { status: 503 });
  const resend = new Resend(key);
  const payload = await request.text(); // raw body is required for signature verification

  let event: { type: string; data: { email_id?: string; from?: string; subject?: string; to?: string[] } };
  try {
    event = resend.webhooks.verify({
      payload,
      headers: { id: request.headers.get('svix-id') ?? '', timestamp: request.headers.get('svix-timestamp') ?? '', signature: request.headers.get('svix-signature') ?? '' },
      webhookSecret: secret,
    }) as typeof event;
  } catch { return new Response('invalid signature', { status: 401 }); }
  if (event.type !== 'email.received' || !event.data.email_id) return new Response('ignored');
  const to = (event.data.to ?? []).map(addr);
  if (!to.some((a) => a.endsWith('@sanatanfacts.online'))) return new Response('other domain'); // webhook is account-wide

  // --- demo people: keep their mail for the walkthrough scripts, never forward it ---
  const demo = to.filter(isDemoEmail);
  if (demo.length && storeReady()) {
    const { data: mail, error } = await resend.emails.receiving.get(event.data.email_id);
    if (error || !mail) return new Response('fetch failed', { status: 500 });
    const m = mail as { text?: string; html?: string };
    for (const a of demo) await storeDemoMail(a, { at: new Date().toISOString(), from: event.data.from ?? '', subject: event.data.subject ?? '', text: m.text ?? '', html: m.html });
    return new Response('demo stored');
  }

  // --- submission by email ---
  if (to.some((a) => SUBMIT.test(a)) && storeReady()) {
    const { data: mail, error } = await resend.emails.receiving.get(event.data.email_id);
    if (error || !mail) return new Response('fetch failed', { status: 500 });
    const from = event.data.from ?? '';
    const sender = addr(from);
    const contributor = contributorId('e', sender);
    if (await rateLimited(contributor)) return new Response('rate limited');
    if (await isBlocked(contributor)) return new Response('blocked');
    const body = `${event.data.subject ?? ''}\n${(mail as { text?: string }).text ?? ''}`.split(/\n-- \n|\nOn .+ wrote:\n/)[0];
    const p = parseFreeText(body, await knownSlugs(url.origin));
    if (p.text.length < 15) return new Response('too short');
    const moderator = await nextModerator().catch(() => undefined);
    const sub = await addSubmission({ ...(moderator ? { moderator } : {}), channel: 'email', contributor, name: displayName(from), avatar: '', target: p.target, kind: p.kind, text: p.text, links: p.links, fields: p.fields });
    if (sub.spam?.level === 'spam') return new Response('held as likely spam'); // no auto-reply to likely spam
    await checkDuplicates(sub).catch(() => {});
    await resend.emails.send({
      from: 'Sanatan Facts <submit@sanatanfacts.online>', to: [sender], subject: `Received: your ${p.kind} (#${sub.id})`,
      text: `Thank you! Your ${p.kind} on ${p.target === 'new' ? 'a new topic' : p.target} is queued for review (#${sub.id}).\n\nVolunteer reviewers will check it against primary sources at the next review drive. If it is accepted you'll be credited by name on https://sanatanfacts.online/contributors\n\nTip: tag your message with #correction #source #confirm #new or #seen, plus the entry name, e.g. "#correction #krishna …".\n\n— Sanatan Facts`,
    }, { idempotencyKey: `ack/${sub.id}` });
    return new Response('queued');
  }

  // --- everything else: forward to the maintainer ---
  if (!fwd) return new Response('no forward target');
  const { error } = await resend.emails.receiving.forward(
    { emailId: event.data.email_id, to: fwd.split(',').map((s) => s.trim()), from: 'Sanatan Facts <forward@sanatanfacts.online>' },
    { idempotencyKey: `forward/${event.data.email_id}` },
  );
  if (error) { console.error('forward failed', error.message); return new Response('forward failed', { status: 500 }); }
  return new Response('ok');
};
