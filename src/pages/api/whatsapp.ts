/**
 * WhatsApp Business Cloud API webhook (Meta).
 * Anyone can WhatsApp the Sanatan Facts number:  "#correction #krishna <explanation> <link>"
 * Env: WHATSAPP_VERIFY_TOKEN (you choose), WHATSAPP_APP_SECRET (Meta app secret),
 *      WHATSAPP_TOKEN (permanent system-user token), WHATSAPP_PHONE_NUMBER_ID
 */
import type { APIRoute } from 'astro';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { nextModerator, checkDuplicates } from '../../lib/flow';
import { addSubmission, contributorId, parseFreeText, rateLimited, storeReady } from '../../lib/store';
import { knownSlugs } from '../../lib/auth';

export const prerender = false;

// Meta's one-time verification handshake
export const GET: APIRoute = ({ url }) => {
  const ok = url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === process.env.WHATSAPP_VERIFY_TOKEN && process.env.WHATSAPP_VERIFY_TOKEN;
  return ok ? new Response(url.searchParams.get('hub.challenge') ?? '') : new Response('forbidden', { status: 403 });
};

async function reply(to: string, body: string) {
  const id = process.env.WHATSAPP_PHONE_NUMBER_ID, token = process.env.WHATSAPP_TOKEN;
  if (!id || !token) return;
  await fetch(`https://graph.facebook.com/v21.0/${id}/messages`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body, preview_url: false } }),
  }).catch(() => {});
}

const HELP = `🙏 Namaste! Send a correction to Sanatan Facts like this:\n\n#correction #krishna The 16,100 wives were rescued captives (Bhāgavata 10.59) https://link\n\nTags: #correction #source #confirm #new #seen (for something you saw online). Add the entry name as a tag, e.g. #gita-2-47 #kali #rama-setu.\n\nEvery accepted contribution is credited by name on sanatanfacts.online`;

export const POST: APIRoute = async ({ request, url }) => {
  const raw = await request.text();
  const secret = process.env.WHATSAPP_APP_SECRET;
  const sig = request.headers.get('x-hub-signature-256') ?? '';
  if (!secret) return new Response('not configured', { status: 503 });
  const expected = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return new Response('bad signature', { status: 401 });

  type Msg = { from: string; id: string; type: string; text?: { body: string } };
  const body = JSON.parse(raw) as { entry?: { changes?: { value?: { messages?: Msg[]; contacts?: { profile?: { name?: string }; wa_id: string }[] } }[] }[] };
  for (const change of body.entry?.flatMap((e) => e.changes ?? []) ?? []) {
    const v = change.value; if (!v?.messages) continue;
    for (const m of v.messages) {
      if (m.type !== 'text' || !m.text?.body) { await reply(m.from, HELP); continue; }
      const text = m.text.body.trim();
      if (/^(hi|hello|help|namaste|start)\b/i.test(text) || text.length < 15) { await reply(m.from, HELP); continue; }
      if (!storeReady()) { await reply(m.from, 'Thank you! Submissions open very soon. Please try again in a day.'); continue; }
      const contributor = contributorId('w', m.from);
      if (await rateLimited(contributor)) { await reply(m.from, 'You have sent many submissions this hour. Please try again later 🙏'); continue; }
      const name = (v.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? 'WhatsApp contributor').slice(0, 80);
      const p = parseFreeText(text, await knownSlugs(url.origin));
      const moderator = await nextModerator().catch(() => undefined);
    const sub = await addSubmission({ ...(moderator ? { moderator } : {}), channel: 'whatsapp', contributor, name, avatar: '', target: p.target, kind: p.kind, text: p.text, links: p.links, fields: p.fields });
    if (sub.spam?.level === 'spam') continue; // no reply to likely spam
    await checkDuplicates(sub).catch(() => {});
      await reply(m.from, `✅ Received your ${p.kind}${p.target !== 'new' ? ` on ${p.target.split('/')[1]}` : ''} (#${sub.id}). Volunteer reviewers will check it against the sources at the next review drive. You'll be credited as "${name}" if accepted.\n\nFollow it: https://sanatanfacts.online/${p.target === 'new' ? 'contributors' : p.target}`);
    }
  }
  return new Response('ok'); // always 200 quickly so Meta doesn't retry
};
