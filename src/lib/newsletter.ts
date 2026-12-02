/**
 * Weekly newsletter: what got approved this week and how the community is growing.
 * Anyone can subscribe with their email (confirmed by a link: double opt-in); signed-in people tick a box.
 * Every email carries a one-click unsubscribe link (HMAC token, no login needed).
 *
 * Keys: news:subs HASH sha256(email) → JSON {email, at, via};  news:pending:{token} STRING email (2 days);
 *       news:issue:{week} JSON issue;  news:issues ZSET week → time
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Resend } from 'resend';
import { redis, bump } from './store';
import { siteUrl, sendMail } from './mail';

const env = (k: string) => process.env[k] ?? (import.meta.env as Record<string, string | undefined> | undefined)?.[k];
const h = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32);
const sig = (id: string) => createHmac('sha256', env('BETTER_AUTH_SECRET') ?? 'dev').update(`news:${id}`).digest('hex').slice(0, 32);
export const unsubLink = (email: string) => { const id = h(email); return `${siteUrl()}/api/newsletter?u=${id}&t=${sig(id)}`; };
export const checkUnsub = (id: string, t: string) => /^[0-9a-f]{32}$/.test(id) && /^[0-9a-f]{32}$/.test(t) && timingSafeEqual(Buffer.from(sig(id)), Buffer.from(t));

/** Signed-in people have a verified email already: no confirmation needed. */
export async function subscribeSignedIn(email: string, c: string) {
  const id = h(email);
  await redis(['HSET', 'news:subs', id, JSON.stringify({ email: email.toLowerCase(), at: new Date().toISOString(), via: c })], bump('subscribers'));
}
export async function unsubscribeEmail(email: string) { await unsubscribeId(h(email)); }
export async function unsubscribeId(id: string) { await redis(['HDEL', 'news:subs', id], bump('unsubscribed')); }

/** Public form: send a confirmation link (the address is only stored once confirmed). */
export async function askToSubscribe(email: string) {
  const token = randomBytes(18).toString('base64url');
  await redis(['SET', `news:pending:${token}`, email.trim().toLowerCase(), 'EX', 172800]);
  await sendMail(email, 'Please confirm your Sanatan Facts weekly update', [
    'You (or someone using your address) asked for the Sanatan Facts weekly update: what was checked and approved each week.',
    ['Yes, send me the weekly update', `${siteUrl()}/api/newsletter?c=${token}`],
    'If you did not ask for this, ignore this email and nothing will be sent.',
  ]);
}
export async function confirmSubscribe(token: string) {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return false;
  const [email] = await redis<string | null>(['GET', `news:pending:${token}`]);
  if (!email) return false;
  await redis(['DEL', `news:pending:${token}`], ['HSET', 'news:subs', h(email), JSON.stringify({ email, at: new Date().toISOString(), via: 'form' })], bump('subscribers'));
  return true;
}

export async function subscribers(): Promise<string[]> {
  const [r] = await redis<string[]>(['HGETALL', 'news:subs']);
  const out: string[] = [];
  for (let i = 1; i < (r ?? []).length; i += 2) { try { out.push((JSON.parse(r[i]) as { email: string }).email); } catch { /* skip */ } }
  return out;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export type Issue = { week: string; approved: { id: string; target: string; kind: string; name: string; note: string; status: string }[]; stats: Record<string, number>; totals: Record<string, number> };

/** Send one issue to every subscriber (batches of 100, each with its own unsubscribe link). */
export async function sendIssue(issue: Issue) {
  const key = env('RESEND_API_KEY'); if (!key) throw new Error('RESEND_API_KEY missing');
  const list = await subscribers(); if (!list.length) return 0;
  const s = issue.stats; const site = siteUrl();
  const lines = issue.approved.slice(0, 25).map((a) => `<li><a href="${site}/${esc(a.target)}">${esc(a.target.replace(/^(facts|dictionary)\//, ''))}</a>: ${esc(a.kind)} by ${esc(a.name)}${a.status === 'partial' ? ' (partly)' : ''}. ${esc(a.note.slice(0, 200))}</li>`).join('');
  const html = (email: string) => `<div style="font-family:system-ui,sans-serif;font-size:18px;line-height:1.5;color:#222;max-width:640px">
<p>Namaste,</p><p>Here is what the Sanatan Facts community checked this week (week of ${issue.week}).</p>
<h2 style="font-size:20px">Approved this week (${issue.approved.length})</h2>${lines ? `<ul>${lines}</ul>` : '<p>Nothing was approved this week. The reviewers are working through the queue.</p>'}
<h2 style="font-size:20px">The community this week</h2><ul>
<li>${s.submitted ?? 0} new suggestions, ${s.decided ?? 0} decided, ${s.votes ?? 0} votes</li>
<li>${s.signups ?? 0} people joined; ${s.new_reviewer ?? 0} new reviewers, ${s.new_moderator ?? 0} new moderators, ${s.new_marketeer ?? 0} new marketeers</li>
<li>In all: ${issue.totals.reviewers ?? 0} reviewers, ${issue.totals.moderators ?? 0} moderators, ${issue.totals.waiting ?? 0} suggestions waiting for review</li></ul>
<p><a href="${site}/help-needed" style="display:inline-block;background:#b5541b;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:700">See where help is needed</a></p>
<p style="font-size:14px;color:#666">You get this because you asked for the weekly update. <a href="${unsubLink(email)}">Stop these emails</a>.</p></div>`;
  const resend = new Resend(key); let sent = 0;
  for (let i = 0; i < list.length; i += 100) {
    const batch = list.slice(i, i + 100).map((to) => ({
      from: 'Sanatan Facts <hello@sanatanfacts.online>', to: [to], subject: `Sanatan Facts this week: ${issue.approved.length} approved`, html: html(to),
      headers: { 'List-Unsubscribe': `<${unsubLink(to)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    }));
    const { error } = await resend.batch.send(batch, { idempotencyKey: `news/${issue.week}/${i}` });
    if (error) console.error('newsletter batch failed', error.message); else sent += batch.length;
  }
  return sent;
}
