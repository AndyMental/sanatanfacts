/** Shared guard for scheduled jobs: Vercel sends `Authorization: Bearer $CRON_SECRET`. */
import { createHash, timingSafeEqual } from 'node:crypto';
export function cronOk(request: Request) {
  const want = process.env.CRON_SECRET; const got = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!want || !got) return false;
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(want), h(got));
}
export const superAdminEmails = () => (process.env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
