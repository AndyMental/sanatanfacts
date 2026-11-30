/**
 * Resend inbound webhook: mail sent to any address @sanatanfacts.online
 * (contact@, sponsor@, hello@ …) is forwarded to the maintainer's inbox.
 * Env: RESEND_API_KEY, RESEND_WEBHOOK_SECRET, FORWARD_TO (comma-separated).
 */
import type { APIRoute } from 'astro';
import { Resend } from 'resend';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const key = process.env.RESEND_API_KEY, secret = process.env.RESEND_WEBHOOK_SECRET, to = process.env.FORWARD_TO;
  if (!key || !secret || !to) return new Response('inbound not configured', { status: 503 });
  const resend = new Resend(key);
  const payload = await request.text(); // raw body is required for signature verification

  let event: { type: string; data: { email_id?: string; from?: string; subject?: string } };
  try {
    event = resend.webhooks.verify({
      payload,
      headers: {
        id: request.headers.get('svix-id') ?? '',
        timestamp: request.headers.get('svix-timestamp') ?? '',
        signature: request.headers.get('svix-signature') ?? '',
      },
      webhookSecret: secret,
    }) as typeof event;
  } catch {
    return new Response('invalid signature', { status: 401 });
  }
  if (event.type !== 'email.received' || !event.data.email_id) return new Response('ignored', { status: 200 });

  const { error } = await resend.emails.receiving.forward(
    { emailId: event.data.email_id, to: to.split(',').map((s) => s.trim()), from: 'Sanatan Facts <forward@sanatanfacts.online>' },
    { idempotencyKey: `forward/${event.data.email_id}` },
  );
  if (error) {
    console.error('forward failed', error.message);
    return new Response('forward failed', { status: 500 }); // Resend retries the webhook
  }
  return new Response('ok', { status: 200 });
};
