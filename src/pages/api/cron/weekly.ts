/**
 * Weekly job (Monday 09:00 IST):
 *  - weekly digests for people who chose "one email a week"
 *  - a reminder to every reviewer and moderator: how many items are waiting and how old the oldest is
 *  - the newsletter for subscribers: what was approved last week and how the community grew (also kept for /updates)
 *  - a summary for the super admin
 */
import type { APIRoute } from 'astro';
import { redis, storeReady, weekKey } from '../../../lib/store';
import { subsById, pendingIds, names } from '../../../lib/admin';
import { prefsOf, rebalancePods } from '../../../lib/flow';
import { emailFor } from '../../../lib/people';
import { notify, sendMail, siteUrl } from '../../../lib/mail';
import { sendIssue, type Issue } from '../../../lib/newsletter';
import { cronOk, superAdminEmails } from '../../../lib/cron';
export const prerender = false;
const DAY = 86_400_000;

export const GET: APIRoute = async ({ request }) => {
  if (!cronOk(request)) return new Response('Not found', { status: 404 });
  if (!storeReady()) return Response.json({ skipped: 'store' });
  const out: Record<string, number> = {};

  // 1. digests
  const [who] = await redis<string[]>(['SMEMBERS', 'digest:who']);
  out.digests = 0;
  for (const c of who ?? []) {
    const [rows] = await redis<string[]>(['LRANGE', `digest:${c}`, 0, -1]);
    const items = (rows ?? []).map((r) => { try { return JSON.parse(r) as { at: string; subject: string; text: string }; } catch { return null; } }).filter(Boolean) as { at: string; subject: string; text: string }[];
    const email = items.length ? await emailFor(c) : null;
    if (email) { await sendMail(email, `Your Sanatan Facts week: ${items.length} update(s)`, [...items.map((i) => `${i.at.slice(0, 10)} · ${i.subject}. ${i.text}`), ['See my submissions', `${siteUrl()}/me#posts`]]).catch(() => {}); out.digests++; }
    await redis(['DEL', `digest:${c}`], ['SREM', 'digest:who', c]);
  }

  // 2. reviewer and moderator reminders
  const queue = (await subsById(await pendingIds())).filter((s) => s.status === 'pending' && !s.hidden);
  const oldest = queue[0] ? Math.floor((Date.now() - Date.parse(queue[0].submitted)) / DAY) : 0;
  const [revs, mods, mods2] = await redis<string[]>(['SMEMBERS', 'role:reviewer'], ['SMEMBERS', 'role:moderator'], ['SMEMBERS', 'role:coordinator']);
  const team = [...new Set([...(revs ?? []), ...(mods ?? []), ...(mods2 ?? [])])];
  out.reminders = 0;
  if (queue.length) for (const c of team) {
    if ((await prefsOf(c)).mail === 'none') continue;
    const mine = queue.filter((s) => s.moderator === c).length;
    await notify(await emailFor(c), `${queue.length} suggestion(s) waiting for review`, [
      `${queue.length} suggestions are waiting for review. The oldest has waited ${oldest} days. Please review them in order, oldest first.`,
      ...(mine ? [`${mine} of them are yours to look after as moderator.`] : []), ['Open the Volunteer desk', `${siteUrl()}/admin#submissions`],
    ]); out.reminders++;
  }

  // 3. newsletter for the week that just ended
  const thisWeek = weekKey(); const last = new Date(Date.parse(thisWeek) - 7 * DAY); const week = weekKey(last);
  const [done] = await redis<string[]>(['GET', `news:sent:${week}`]);
  if (!done) {
    const [ids, statsRaw] = await redis<unknown>(['ZRANGEBYSCORE', 'decided', last.getTime(), Date.parse(thisWeek) - 1], ['HGETALL', `stats:${week}`]);
    const decided = (await subsById((ids as string[]) ?? [])).filter((s) => (s.status === 'accepted' || s.status === 'partial') && !s.hidden);
    const stats: Record<string, number> = {}; const sr = (statsRaw as string[]) ?? [];
    for (let i = 0; i < sr.length; i += 2) stats[sr[i]] = Number(sr[i + 1]);
    const pods = await rebalancePods();
    const nm = await names(decided.map((s) => s.contributor));
    const issue: Issue = {
      week, stats, totals: { reviewers: pods.reviewers, moderators: pods.moderators, waiting: queue.length },
      approved: decided.map((s) => ({ id: s.id, target: s.target, kind: s.kind, name: nm[s.contributor]?.name ?? s.name, note: s.note ?? '', status: s.status })),
    };
    await redis(['SET', `news:issue:${week}`, JSON.stringify(issue)], ['ZADD', 'news:issues', last.getTime(), week], ['SET', `news:sent:${week}`, '1', 'EX', 60 * DAY / 1000]);
    out.newsletter = await sendIssue(issue).catch((e) => { console.error('newsletter', (e as Error).message); return 0; });

    // 4. super admin summary
    const [reports, delreqs] = await redis<number>(['ZCARD', 'reports:open'], ['ZCARD', 'delreqs']);
    const esc = queue.filter((s) => s.escalated).length;
    for (const e of superAdminEmails()) await notify(e, `Sanatan Facts week of ${week}`, [
      `${stats.submitted ?? 0} new suggestions, ${stats.decided ?? 0} decided (${stats.accepted ?? 0} accepted, ${stats.partial ?? 0} partly, ${stats.rejected ?? 0} not accepted), ${stats.duplicates ?? 0} duplicates, ${stats.appeals ?? 0} appeals.`,
      `${stats.signups ?? 0} people joined, ${stats.votes ?? 0} votes, ${stats.reports ?? 0} reports. New: ${stats.new_reviewer ?? 0} reviewers, ${stats.new_moderator ?? 0} moderators, ${stats.new_marketeer ?? 0} marketeers.`,
      `Now: ${queue.length} waiting (oldest ${oldest} days), ${esc} escalated to you, ${reports} open reports, ${delreqs} deletion requests.`,
      `Team: ${pods.reviewers} reviewers, ${pods.moderators} moderators${pods.need ? `; you need ${pods.need} more moderator(s) (1 per 3 reviewers)` : ''}.`,
      ['Open the Volunteer desk', `${siteUrl()}/admin`],
    ]);
  }
  await redis(['LPUSH', 'audit', JSON.stringify({ ts: new Date().toISOString(), actor: 'system', action: 'cron.weekly', subject: 'mail', note: JSON.stringify(out) })]);
  return Response.json(out);
};
