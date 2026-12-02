/**
 * Demo people for walkthroughs and end-to-end tests.
 *
 * A demo person signs in with an address like `demo-reviewer@sanatanfacts.online`. Mail to that domain already
 * arrives through Resend inbound (/api/inbound); for demo addresses it is stored here instead of being forwarded,
 * so a script (or the walkthrough recorder) can read the sign-in code and show the person's inbox on screen.
 *
 * Keys:
 *   demo:mail:{local}   LIST JSON DemoMail, newest first (last 50, expires after 14 days)
 * Access: the super admin, or a caller with the `x-demo-key` header equal to DEMO_INBOX_KEY (constant-time).
 */
import { timingSafeEqual } from 'node:crypto';
import { redis } from './store';

export const DEMO_DOMAIN = 'sanatanfacts.online';
const DEMO_RE = /^demo-[a-z0-9-]{1,30}@sanatanfacts\.online$/;
export const isDemoEmail = (email?: string | null) => !!email && DEMO_RE.test(email.toLowerCase().trim());
export const demoLocal = (email: string) => email.toLowerCase().trim().split('@')[0];

export type DemoMail = { at: string; from: string; subject: string; text: string; html?: string };

export async function storeDemoMail(to: string, m: DemoMail) {
  const key = `demo:mail:${demoLocal(to)}`;
  await redis(['LPUSH', key, JSON.stringify({ ...m, text: m.text.slice(0, 20000), html: m.html?.slice(0, 60000) })], ['LTRIM', key, 0, 49], ['EXPIRE', key, 14 * 86400]);
}

export async function demoMail(local: string): Promise<DemoMail[]> {
  if (!/^demo-[a-z0-9-]{1,30}$/.test(local)) return [];
  const [rows] = await redis<string[]>(['LRANGE', `demo:mail:${local}`, 0, 49]);
  return (rows ?? []).map((r) => JSON.parse(r));
}

export function demoKeyOk(request: Request) {
  const want = process.env.DEMO_INBOX_KEY ?? '';
  const got = request.headers.get('x-demo-key') ?? '';
  if (want.length < 24 || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

/** The six-digit sign-in code in the newest mail, if any. */
export const codeIn = (m?: DemoMail) => m?.text.match(/\b(\d{6})\b/)?.[1] ?? null;
