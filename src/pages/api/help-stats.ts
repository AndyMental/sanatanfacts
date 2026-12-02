/**
 * Public, aggregate-only numbers for /help-needed: where volunteers are needed right now.
 * Never returns names, ids, emails, phone numbers or Zoom links. CDN-cached for about 5 minutes.
 */
import type { APIRoute } from 'astro';
import { redis, storeReady } from '../../lib/store';
import { ROLES, type Drive, type Role } from '../../lib/roles';

export const prerender = false;

export type HelpStats = {
  pending: number;                    // submissions waiting for the next review drive
  nominations: number;                // open volunteer nominations
  roles: Record<Role, number>;        // validated people per role
  nextDrive: { date: string; kind: Drive['kind'] } | null; // date only (YYYY-MM-DD, IST)
  updated: string;
};

const CACHE = 'public, s-maxage=300, stale-while-revalidate=600';

export const GET: APIRoute = async () => {
  if (!storeReady()) return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  try {
    const now = Date.now();
    const [pending, nominations, upcoming, ...counts] = await redis<number | string[]>(
      ['LLEN', 'queue:pending'],
      ['ZCARD', 'noms:pending'],
      ['ZRANGEBYSCORE', 'events', now, '+inf', 'LIMIT', 0, 10],
      ...ROLES.map((r) => ['SCARD', `role:${r}`]),
    );
    let nextDrive: HelpStats['nextDrive'] = null;
    const ids = (upcoming as string[]) ?? [];
    if (ids.length) {
      const [vals] = await redis<(string | null)[]>(['MGET', ...ids.map((i) => `event:${i}`)]);
      for (const v of vals) {
        if (!v) continue;
        const d = JSON.parse(v) as Drive;
        if (d.status !== 'planned') continue;
        // Date only, in India time, so a 7 pm IST call never shows as the previous day.
        const date = new Date(d.start).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        nextDrive = { date, kind: d.kind };
        break;
      }
    }
    const body: HelpStats = {
      pending: Number(pending) || 0,
      nominations: Number(nominations) || 0,
      roles: Object.fromEntries(ROLES.map((r, i) => [r, Number(counts[i]) || 0])) as Record<Role, number>,
      nextDrive,
      updated: new Date(now).toISOString(),
    };
    return Response.json(body, { headers: { 'cache-control': CACHE } });
  } catch (e) {
    console.error('help-stats failed', (e as Error).message);
    return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
};
