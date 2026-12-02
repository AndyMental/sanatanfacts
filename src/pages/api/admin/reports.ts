/** Reports for moderators and administrators. Each block is a table the client can download as CSV. */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, allSubs, allDrives, allNominations, names, lastWeeks, weekOf } from '../../../lib/admin';
import { KINDS } from '../../../lib/store';
import { ROLES } from '../../../lib/roles';
export const prerender = false;
const Body = z.object({ credential: Cred, weeks: z.number().int().min(4).max(52).default(12) });
const STATUSES = ['pending', 'accepted', 'partial', 'rejected'] as const;
const pct = (sorted: number[], p: number) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0;
export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body, 'manage');
  if ('error' in g) return g.error;
  const { body } = g;
  const [subs, drives, noms] = await Promise.all([allSubs(), allDrives(), allNominations()]);

  // 1. by status and kind per week
  const weeks = lastWeeks(body.weeks); const wi = new Map(weeks.map((w, i) => [w, i]));
  const weekly = weeks.map((w) => ({ week: w, total: 0, ...Object.fromEntries(STATUSES.map((s) => [s, 0])), ...Object.fromEntries(KINDS.map((k) => [k, 0])) })) as Record<string, number | string>[];
  for (const s of subs) { const i = wi.get(weekOf(s.submitted)); if (i === undefined) continue; const r = weekly[i] as Record<string, number>; r.total++; r[s.status] = (r[s.status] ?? 0) + 1; r[s.kind] = (r[s.kind] ?? 0) + 1; }

  // 2. basis mix
  const basis = new Map<string, { total: number; accepted: number }>();
  for (const s of subs) { const b = s.fields?.basis || (s.kind === 'endorse' || s.kind === 'sighting' ? 'n/a' : 'unstated'); const x = basis.get(b) ?? { total: 0, accepted: 0 }; x.total++; if (s.status === 'accepted' || s.status === 'partial') x.accepted++; basis.set(b, x); }

  // 3. top entries by open submissions
  const entries = new Map<string, { open: number; total: number }>();
  for (const s of subs) { const x = entries.get(s.target) ?? { open: 0, total: 0 }; x.total++; if (s.status === 'pending') x.open++; entries.set(s.target, x); }

  // 4. top contributors
  const people = new Map<string, { name: string; total: number; accepted: number; partial: number; rejected: number; pending: number }>();
  for (const s of subs) { const x = people.get(s.contributor) ?? { name: s.name, total: 0, accepted: 0, partial: 0, rejected: 0, pending: 0 }; x.total++; if (s.status in x) (x as Record<string, number | string>)[s.status] = (x as Record<string, number>)[s.status] + 1; people.set(s.contributor, x); }

  // 5. nomination funnel
  const funnel = { submitted: noms.length, pending: 0, 'needs-info': 0, approved: 0, rejected: 0 } as Record<string, number>;
  for (const n of noms) funnel[n.status] = (funnel[n.status] ?? 0) + 1;
  const byRole = ROLES.map((r) => ({ role: r, asked: noms.filter((n) => n.roles.includes(r)).length, granted: noms.filter((n) => n.granted?.includes(r)).length }));

  // 6. drive throughput
  const dnames = await names(drives.map((d) => d.coordinator));
  const throughput = drives.sort((x, y) => y.start.localeCompare(x.start)).map((d) => {
    const decided = subs.filter((s) => s.drive === d.id && s.status !== 'pending');
    return { id: d.id, title: d.title, kind: d.kind, start: d.start.slice(0, 10), status: d.status, coordinator: dnames[d.coordinator]?.name ?? d.coordinator,
      reviewers: d.reviewers.length, targets: d.targets.length, decided: decided.length,
      perHour: d.durationMin ? Math.round((decided.length / (d.durationMin / 60)) * 10) / 10 : 0 };
  });

  // 7. time from submission to decision (hours)
  const hours = subs.filter((s) => s.decidedAt).map((s) => (Date.parse(s.decidedAt!) - Date.parse(s.submitted)) / 3_600_000).filter((h) => h >= 0).sort((x, y) => x - y);
  const buckets = [['< 1 day', 24], ['1–3 days', 72], ['3–7 days', 168], ['1–2 weeks', 336], ['2–4 weeks', 672], ['> 4 weeks', Infinity]] as const;
  let lo = 0;
  const dist = buckets.map(([label, hi]) => { const n = hours.filter((h) => h >= lo && h < hi).length; lo = hi; return { bucket: label, decisions: n }; });
  const r1 = (n: number) => Math.round(n * 10) / 10;

  return json(200, {
    weekly, kinds: KINDS, statuses: STATUSES,
    basis: [...basis].map(([b, x]) => ({ basis: b, ...x })).sort((x, y) => y.total - x.total),
    entries: [...entries].map(([target, x]) => ({ target, ...x })).filter((x) => x.open > 0).sort((x, y) => y.open - x.open || y.total - x.total).slice(0, 25),
    contributors: [...people].map(([contributor, x]) => ({ contributor, ...x })).sort((x, y) => y.total - x.total).slice(0, 25),
    funnel, byRole, throughput,
    decisionTime: { decisions: hours.length, medianHours: r1(pct(hours, 0.5)), p90Hours: r1(pct(hours, 0.9)), meanHours: r1(hours.reduce((s, h) => s + h, 0) / (hours.length || 1)), dist },
  });
};
