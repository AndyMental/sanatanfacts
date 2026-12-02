/** Plain, senior-friendly emails sent through Resend. Server-only. Never throws for notifications. */
import { Resend } from 'resend';

const env = (k: string): string | undefined => process.env[k] ?? (import.meta.env as Record<string, string | undefined> | undefined)?.[k];
export const siteUrl = () => env('BETTER_AUTH_URL') ?? (env('VERCEL_BRANCH_URL') ? `https://${env('VERCEL_BRANCH_URL')}` : 'https://sanatanfacts.online');

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** paragraphs: plain strings; a [text, url] pair becomes a big button. */
export async function sendMail(to: string, subject: string, paragraphs: (string | [string, string])[], from = 'Sanatan Facts <hello@sanatanfacts.online>') {
  const key = env('RESEND_API_KEY');
  if (!key) throw new Error('Email is not configured (RESEND_API_KEY).');
  const text = ['Namaste,', ...paragraphs.map((p) => (Array.isArray(p) ? `${p[0]}: ${p[1]}` : p)), 'Sanatan Facts'].join('\n\n');
  const html = `<div style="font-family:system-ui,sans-serif;font-size:18px;line-height:1.5;color:#222"><p>Namaste,</p>${paragraphs.map((p) => (Array.isArray(p)
    ? `<p><a href="${esc(p[1])}" style="display:inline-block;background:#b5541b;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:700">${esc(p[0])}</a></p>`
    : `<p>${esc(p)}</p>`)).join('')}<p>Sanatan Facts</p></div>`;
  const { error } = await new Resend(key).emails.send({ from, to: [to], subject, text, html });
  if (error) throw new Error(`Could not send email: ${error.message}`);
}

/** Fire-and-forget notification: logs, never fails the request. */
export const notify = (to: string | null | undefined, subject: string, paragraphs: (string | [string, string])[]) =>
  to ? sendMail(to, subject, paragraphs).catch((e) => console.error('notify failed', subject, (e as Error).message)) : Promise.resolve();
