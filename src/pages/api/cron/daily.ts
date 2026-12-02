/**
 * Daily job (07:00 IST): keep the review queue moving.
 *  - pair reviewers with moderators (1 moderator per 3 reviewers)
 *  - give every waiting item a moderator (first in, first out) and run the duplicate check on items that missed it
 *  - hand stuck items to the super admin: 3+ reviews without agreement and no new review for ESCALATE_DAYS
 *  - warn each moderator once about their items waiting more than AGE_ALERT_DAYS
 */
import type { APIRoute } from 'astro';
import { redis, storeReady, withStep, bump } from '../../../lib/store';
import { subsById, pendingIds } from '../../../lib/admin';
import { rebalancePods, nextModerator, checkDuplicates, tellPerson, AGE_ALERT_DAYS, ESCALATE_DAYS } from '../../../lib/flow';
import { tally, SIGNOFFS_NEEDED } from '../../../lib/roles';
import { notify, siteUrl } from '../../../lib/mail';
import { cronOk, superAdminEmails } from '../../../lib/cron';
export const prerender = false;
const DAY = 86_400_000;

export const GET: APIRoute = async ({ request }) => {
  if (!cronOk(request)) return new Response('Not found', { status: 404 });
  if (!storeReady()) return Response.json({ skipped: 'store' });
  const pods = await rebalancePods();
  const queue = (await subsById(await pendingIds())).filter((s) => s.status === 'pending' && !s.hidden);
  const now = Date.now(); const at = new Date().toISOString();
  const escalated: string[] = []; const aged = new Map<string, string[]>();
  for (const s0 of queue) {
    let s = s0; let changed = false;
    if (!s.moderator) { const m = await nextModerator(); if (m) { s = withStep({ ...s, moderator: m }, 'system', 'moderator-assigned'); changed = true; } }
    if (!s.dupChecked) { await checkDuplicates(s).catch(() => {}); const [r] = await redis<string | null>(['GET', `sub:${s.id}`]); if (r) s = { ...JSON.parse(r), moderator: s.moderator, history: s.history }; changed = true; }
    const so = Object.values(s.signoffs ?? {});
    const last = so.reduce((m, x) => Math.max(m, Date.parse(x.at)), 0);
    if (!s.escalated && so.length >= SIGNOFFS_NEEDED && !tally(s.signoffs) && now - last > ESCALATE_DAYS * DAY) {
      const reason = `${so.length} reviews without agreement (${so.map((x) => x.v).join(', ')}) and no new review for ${ESCALATE_DAYS} days`;
      s = withStep({ ...s, escalated: { at, reason } }, 'system', 'escalated', reason); changed = true; escalated.push(`${s.id} (${s.target}): ${reason}`);
    }
    if (!s.agedAlerted && now - Date.parse(s.submitted) > AGE_ALERT_DAYS * DAY) {
      s = { ...s, agedAlerted: true }; changed = true;
      const k = s.moderator ?? '';
      aged.set(k, [...(aged.get(k) ?? []), `${s.id}: ${s.kind} on ${s.target}, waiting ${Math.floor((now - Date.parse(s.submitted)) / DAY)} days`]);
    }
    if (changed) await redis(['SET', `sub:${s.id}`, JSON.stringify(s)]);
  }
  const desk = `${siteUrl()}/admin#submissions`;
  for (const [m, lines] of aged) {
    if (m) await tellPerson(m, `${lines.length} item(s) waiting more than a week`, ['These items you look after have waited more than a week. Please bring them to the next review session.', ...lines.slice(0, 30), ['Open the Volunteer desk', desk]]).catch(() => {});
  }
  const admins = superAdminEmails();
  const noMod = aged.get('') ?? [];
  if (escalated.length || noMod.length || pods.need) for (const e of admins) await notify(e, `Review desk: ${escalated.length} escalated, ${noMod.length} ageing without a moderator`, [
    ...(escalated.length ? ['Stuck items for your decision (override):', ...escalated] : []),
    ...(noMod.length ? ['Waiting more than a week with no moderator:', ...noMod.slice(0, 30)] : []),
    ...(pods.need ? [`You need ${pods.need} more moderator(s): ${pods.reviewers} reviewers, ${pods.moderators} moderators (1 per 3 reviewers).`] : []),
    ['Open the Volunteer desk', desk],
  ]);
  await redis(bump('escalated', escalated.length), ['LPUSH', 'audit', JSON.stringify({ ts: at, actor: 'system', action: 'cron.daily', subject: 'queue', note: `${queue.length} waiting, ${escalated.length} escalated, ${[...aged.values()].flat().length} ageing alerts` })]);
  return Response.json({ waiting: queue.length, escalated: escalated.length, aged: [...aged.values()].flat().length, pods: { need: pods.need, unpaired: pods.unpaired.length } });
};
