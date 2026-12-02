/** Overview counts and a 12-week trend of submissions and decisions. Moderators and administrators. */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, allSubs, allDrives, lastWeeks, weekOf, names } from '../../../lib/admin';
import { redis } from '../../../lib/store';
import { ROLES } from '../../../lib/roles';
import { rebalancePods, AGE_ALERT_DAYS } from '../../../lib/flow';
export const prerender = false;
const Body = z.object({ credential: Cred });
export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body, 'manage');
  if ('error' in g) return g.error;
  const now = Date.now();
  const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
  const [pendingLen, nomsOpen, decidedMonth, ...roleCounts] = await redis<number>(
    ['LLEN', 'queue:pending'], ['ZCARD', 'noms:pending'], ['ZCOUNT', 'decided', monthStart.getTime(), '+inf'],
    ...ROLES.map((r) => ['SCARD', `role:${r}`]),
  );
  const [subs, drives] = await Promise.all([allSubs(), allDrives()]);
  const weeks = lastWeeks(12);
  const trend = weeks.map((w) => ({ week: w, submissions: 0, decisions: 0 }));
  const idx = new Map(weeks.map((w, i) => [w, i]));
  for (const s of subs) {
    const i = idx.get(weekOf(s.submitted)); if (i !== undefined) trend[i].submissions++;
    if (s.decidedAt) { const j = idx.get(weekOf(s.decidedAt)); if (j !== undefined) trend[j].decisions++; }
  }
  const waiting = subs.filter((s) => s.status === 'pending' && !s.hidden);
  const [reportsOpen] = await redis<number>(['ZCARD', 'reports:open']);
  const pods = await rebalancePods();
  const upcoming = drives.filter((d) => d.status === 'planned' && Date.parse(d.start) + d.durationMin * 60_000 >= now)
    .sort((x, y) => Date.parse(x.start) - Date.parse(y.start));
  return json(200, {
    pending: pendingLen, nominationsOpen: nomsOpen, decisionsThisMonth: decidedMonth,
    roles: Object.fromEntries(ROLES.map((r, i) => [r, roleCounts[i]])),
    upcomingDrives: upcoming.length, nextDrives: upcoming.slice(0, 5).map((d) => ({ id: d.id, title: d.title, start: d.start, kind: d.kind, targets: d.targets.length })),
    trend,
    escalated: waiting.filter((s) => s.escalated).length, aged: waiting.filter((s) => now - Date.parse(s.submitted) > AGE_ALERT_DAYS * 86_400_000).length,
    possibleDuplicates: waiting.filter((s) => s.dups?.length).length,
    spamHeld: subs.filter((s) => s.status === 'pending' && s.hidden && s.spam?.level === 'spam').length, possibleSpam: waiting.filter((s) => s.spam?.level === 'maybe').length, appeals: waiting.filter((s) => s.appeal).length, reportsOpen,
    oldestDays: waiting.length ? Math.floor((now - Math.min(...waiting.map((s) => Date.parse(s.submitted)))) / 86_400_000) : 0,
    pods, names: Object.fromEntries(Object.entries(await names([...pods.pods.flatMap((p) => [p.moderator, ...p.reviewers]), ...pods.unpaired])).map(([k, v]) => [k, v.name])),
  });
};
