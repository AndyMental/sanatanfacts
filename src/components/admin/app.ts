// Client for /admin. Every call goes to /api/admin/* with the session cookie; the server checks roles.
import { roleBadge } from '../../lib/role-badge';
import { currentUser, requireSignIn, signOut } from '../../lib/client-auth';
import { groupedBars, stackedBars, hbars } from './charts';

type Any = Record<string, any>;
type Me = { contributor: string; name: string; avatar: string; roles: string[]; demo?: boolean;
  isAdmin: boolean; isPlatformAdmin: boolean; isSteward: boolean; isModerator: boolean; isReviewer: boolean; isMarketeer: boolean;
  canManage: boolean; canReview: boolean; canSignOff: boolean; canOverride: boolean; canNominate: boolean; canMarket: boolean;
  canRunMarketing: boolean; canPurge: boolean; canBlock: boolean; canAppoint: boolean; canSeePrivate: boolean };

const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector(s) as T;
const $$ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll(s)] as T[];
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const day = (iso?: string | null) => (iso ? iso.slice(0, 10) : '');
const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
const ageDays = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
const ageLabel = (iso: string) => { const d = ageDays(iso); return d < 1 ? 'today' : d === 1 ? '1 day' : `${d} days`; };
const st = (s: string) => `<span class="st ${esc(s)}">${esc(s)}</span>`;
const BASIS: Record<string, string> = { primary: 'Scripture', commentary: 'Commentary', scholarly: 'Scholarship', reference: 'Reference', tradition: 'Tradition', knowhow: 'Know-how', unstated: 'Not stated' };
const entryUrl = (t: string) => (/^(facts|dictionary)\//.test(t) ? `/${t}#talk` : '');
const PALETTE = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const STATUS_C: Record<string, string> = { pending: 'var(--pend)', accepted: 'var(--ok)', partial: 'var(--warn)', rejected: 'var(--bad)' };

let me: Me;

/* ---------------- plumbing ---------------- */
async function api<T = Any>(path: string, body: Any = {}): Promise<T> {
  const r = await fetch(`/api/admin/${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 403 && !(await fetch('/api/auth/get-session').then((x) => x.json()).catch(() => null))?.user) { showGate('Your sign-in expired. Please sign in again.'); }
    throw new Error(j.error ? `${j.error}${j.issues ? `: ${j.issues.join('; ')}` : ''}` : `Request failed (${r.status})`);
  }
  return j as T;
}
let toastT: number | undefined;
function toast(msg: string, err = false) {
  const t = $('[data-toast]'); t.textContent = msg; t.className = `toast${err ? ' err' : ''}`; t.hidden = false;
  clearTimeout(toastT); toastT = window.setTimeout(() => (t.hidden = true), err ? 6000 : 2800);
}
const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e), true);

function toCsv(rows: Any[], cols?: string[]) {
  const c = cols ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => { const s = Array.isArray(v) ? v.join('; ') : v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [c.join(','), ...rows.map((r) => c.map((k) => cell(r[k])).join(','))].join('\n');
}
function download(name: string, text: string, type = 'text/csv') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function copy(text: string) { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { download('agenda.txt', text, 'text/plain'); } }

const drawer = () => $<HTMLDialogElement>('[data-drawer]');
function openDrawer(html: string) { $('[data-drawer-body]').innerHTML = html; const d = drawer(); if (!d.open) d.showModal(); return $('[data-drawer-body]'); }
const closeDrawer = () => drawer().close();

/* ---------------- gate + routing ---------------- */
function showGate(msg = '') {
  $('[data-gate]').hidden = false; $('[data-gate-msg]').textContent = msg;
  $$('[data-view]').forEach((v) => (v.hidden = true)); $('[data-nav]').hidden = true; $('[data-me]').hidden = true;
  requireSignIn($('[data-signin]')).then(() => boot()).catch(() => {});
}

const VIEWS: Record<string, () => Promise<void>> = {
  overview: loadOverview, submissions: loadSubs, nominations: loadNoms, people: loadPeople, drives: loadDrives,
  promote: loadPromote, ideas: loadIdeas, requests: loadRequests, reports: loadReports, audit: loadAudit, flags: loadFlags,
};
const allowedView = (v: string) => ({
  overview: me.canManage, submissions: me.canReview, nominations: me.canNominate, people: me.canManage || me.canNominate,
  drives: me.canReview, promote: me.canMarket, ideas: me.canMarket, requests: me.canPurge, reports: me.canManage, audit: me.canManage, flags: me.canManage,
} as Record<string, boolean>)[v] ?? false;
const firstView = () => Object.keys(VIEWS).find(allowedView) ?? 'submissions';
function route() {
  let v = location.hash.slice(1) || firstView();
  if (!VIEWS[v] || !allowedView(v)) v = firstView();
  $$('[data-view]').forEach((s) => (s.hidden = s.dataset.view !== v));
  $$('[data-view-link]').forEach((a) => { if (a.dataset.viewLink !== v) a.removeAttribute('aria-current'); else a.setAttribute('aria-current', 'page'); });
  VIEWS[v]().catch(fail);
}

async function boot() {
  try { me = await api<Me>('me'); } catch (e) {
    $('[data-gate]').hidden = false;
    $('[data-gate-msg]').innerHTML = `${esc((e as Error).message)} <button class="b sm" data-signout>Sign out</button>`;
    $('[data-signin]').innerHTML = ''; $('[data-signout]')?.addEventListener('click', () => signOut()); return;
  }
  $('[data-gate]').hidden = true;
  const nav = $('[data-nav]'); nav.hidden = false;
  $$('[data-view-link]', nav).forEach((a) => (a.hidden = !allowedView(a.dataset.viewLink!)));
  if (!me.canManage) $('[data-view-link="drives"] span:not(.ic)').textContent = 'My sessions';
  $$('[data-manage-only]').forEach((x) => (x.hidden = !me.canManage));
  $$('[data-signoff-only]').forEach((x) => (x.hidden = !me.canSignOff));
  const role = me.isAdmin ? 'Super admin' : [me.isPlatformAdmin && 'Administrator', me.isSteward && 'Data steward', me.isModerator && 'Moderator', me.isReviewer && 'Reviewer', me.isMarketeer && 'Marketeer'].filter(Boolean).join(' · ');
  const badge = roleBadge({ superAdmin: me.isAdmin, roles: [me.isModerator && 'moderator', me.isReviewer && 'reviewer', me.isMarketeer && 'marketeer'].filter(Boolean) as string[], staff: [me.isPlatformAdmin && 'platform-admin', me.isSteward && 'data-steward'].filter(Boolean) as string[] });
  const rb = $('[data-rolebar]'); rb.hidden = false; rb.style.setProperty('--rb', badge.color);
  rb.innerHTML = `<span class="rb-dot" aria-hidden="true"></span><span>Signed in as <b>${esc(me.name)}</b> · <b>${esc(badge.all.join(' · '))}</b></span><span class="rb-does">${esc(badge.does)}</span>${me.demo ? '<span class="rb-demo">Demo account</span>' : ''}`;
  $$('[data-super-only]').forEach((x) => (x.hidden = !me.isAdmin));
  const m = $('[data-me]'); m.hidden = false;
  m.innerHTML = `<div class="who">${me.avatar ? `<img src="${esc(me.avatar)}" alt="" referrerpolicy="no-referrer">` : ''}<span><b>${esc(me.name)}</b><br><span class="role muted">${role}</span></span></div><button class="b sm" data-signout>Sign out</button>`;
  $('[data-signout]', m).addEventListener('click', () => signOut());
  window.addEventListener('hashchange', route);
  route();
  if (me.canManage) api('overview').then(setBadges).catch(() => {});
}
function setBadges(o: Any) {
  $('[data-badge=submissions]').textContent = o.pending ? String(o.pending) : '';
  const fb = document.querySelector('[data-badge=flags]'); if (fb) fb.textContent = o.reportsOpen ? String(o.reportsOpen) : '';
  $('[data-badge=nominations]').textContent = o.nominationsOpen ? String(o.nominationsOpen) : '';
}

/* ---------------- overview ---------------- */
async function loadOverview() {
  const o = await api('overview'); setBadges(o);
  const card = (n: number, label: string, href: string) => `<a class="kpi" href="${href}"><b>${n}</b><span>${label}</span></a>`;
  $('[data-ov-cards]').innerHTML = [
    card(o.pending, 'Pending submissions', '#submissions'), card(o.nominationsOpen, 'Open nominations', '#nominations'),
    card(o.upcomingDrives, 'Upcoming drives', '#drives'), card(o.decisionsThisMonth, 'Decisions this month', '#reports'),
    card(o.escalated, 'Escalated to super admin', '#submissions'), card(o.aged, `Waiting over a week (oldest ${o.oldestDays} days)`, '#submissions'),
    card(o.possibleDuplicates, 'Possible duplicates', '#submissions'), card(o.appeals, 'Second looks', '#submissions'), card(o.spamHeld ?? 0, 'Held as likely spam', '#submissions'), card(o.reportsOpen, 'Reported posts', '#flags'),
    ...Object.entries(o.roles as Record<string, number>).map(([r, n]) => card(n, `${r[0].toUpperCase()}${r.slice(1)}s`, '#people')),
  ].join('') + (o.pods?.need ? `<p class="notice" style="grid-column:1/-1"><b>${o.pods.need} more moderator(s) needed.</b> The rule is 1 moderator for every 3 reviewers: ${o.pods.reviewers} reviewers, ${o.pods.moderators} moderators.</p>` : '')
    + (o.pods?.pods?.length ? `<details class="panel" style="grid-column:1/-1"><summary><b>Moderator pods</b> <span class="muted small">each moderator leads up to 3 reviewers (first in, first out)</span></summary><ul>${o.pods.pods.map((p: Any) => `<li><b>${esc(o.names?.[p.moderator] ?? p.moderator)}</b>: ${p.reviewers.length ? p.reviewers.map((r: string) => esc(o.names?.[r] ?? r)).join(', ') : '<span class="muted">no reviewers yet</span>'}</li>`).join('')}${o.pods.unpaired.length ? `<li class="muted">Without a moderator: ${o.pods.unpaired.map((r: string) => esc(o.names?.[r] ?? r)).join(', ')}</li>` : ''}</ul></details>` : '');
  const tr = o.trend as { week: string; submissions: number; decisions: number }[];
  $('[data-ov-trend]').innerHTML = groupedBars(tr.map((t) => t.week), [
    { label: 'Submissions', color: 'var(--s1)', values: tr.map((t) => t.submissions) },
    { label: 'Decisions', color: 'var(--s2)', values: tr.map((t) => t.decisions) },
  ], { title: 'Submissions and decisions per week' });
  $('[data-ov-drives]').innerHTML = o.nextDrives.length
    ? `<table class="t">${o.nextDrives.map((d: Any) => `<tr><td class="nowrap">${esc(when(d.start))}</td><td><a href="#drives" data-open-agenda="${esc(d.id)}">${esc(d.title)}</a><br><small class="muted">${esc(d.kind)} · ${d.targets} on agenda</small></td></tr>`).join('')}</table>`
    : '<p class="muted">No drives planned. <a href="#drives">Plan one</a>.</p>';
  $$('[data-open-agenda]', $('[data-ov-drives]')).forEach((a) => a.addEventListener('click', () => { pendingAgenda = a.dataset.openAgenda!; }));
}
$('[data-refresh]')?.addEventListener('click', () => loadOverview().catch(fail));

/* ---------------- submissions ---------------- */
const S = { items: [] as Any[], drives: [] as Any[], scope: 'pending', sel: new Set<string>(), sort: 'place', dir: 1, deciders: {} as Any, needed: 3, turnWindow: 10 };
const tallyLabel = (s: Any) => { const c = (v: string) => s.signoffs.filter((x: Any) => x.v === v).length; return `${c('approve')}✓ ${c('partial')}½ ${c('reject')}✕`; };
const VOTE: Record<string, string> = { approve: 'Approve', partial: 'Partly approve', reject: 'Not accepted' };
async function loadSubs() {
  $('[data-sub-title]').textContent = 'Review queue';
  const r = await api('submissions', { op: 'list', scope: me.canManage ? S.scope : 'pending' });
  S.items = r.items; S.drives = r.drives; S.deciders = r.deciders; S.needed = r.needed ?? 3; S.turnWindow = r.turnWindow ?? 10; S.sel.clear();
  const f = $<HTMLFormElement>('[data-sub-filters]');
  const fill = (name: string, vals: string[], label = (v: string) => v) => {
    const sel = f.elements.namedItem(name) as HTMLSelectElement; const cur = sel.value;
    const keep = [...sel.options].filter((o) => o.value === '' || o.value === '-').map((o) => o.outerHTML).join('');
    sel.innerHTML = keep + vals.map((v) => `<option value="${esc(v)}">${esc(label(v))}</option>`).join(''); sel.value = cur;
  };
  fill('kind', [...new Set(S.items.map((s) => s.kind))].sort());
  fill('basis', [...new Set(S.items.map((s) => s.fields?.basis ?? 'unstated'))].sort(), (v) => BASIS[v] ?? v);
  fill('drive', S.drives.map((d) => d.id), (id) => S.drives.find((d) => d.id === id)?.title ?? id);
  $('#dl-entries').innerHTML = [...new Set(S.items.map((s) => s.target))].sort().map((t) => `<option value="${esc(t)}">`).join('');
  $<HTMLSelectElement>('[data-bulk-drive]').innerHTML = S.drives.filter((d) => d.status === 'planned').map((d) => `<option value="${esc(d.id)}">${esc(d.title)} · ${day(d.start)}</option>`).join('') || '<option value="">No planned sessions</option>';
  renderSubs();
  if (me.canManage) api('overview').then(setBadges).catch(() => {});
}
const isHeld = (s: Any) => s.status === 'pending' && s.hidden && s.spam?.level === 'spam';
const spamWhy = (s: Any) => `${Math.round((s.spam?.score ?? 0) * 100)}% · ${(s.spam?.why ?? []).join('; ') || 'no reasons'}`;
function filteredSubs() {
  const f = Object.fromEntries(new FormData($<HTMLFormElement>('[data-sub-filters]'))) as Record<string, string>;
  const q = (f.q ?? '').toLowerCase().trim();
  return S.items.filter((s) => {
    if (f.kind && s.kind !== f.kind) return false;
    if (f.basis && (s.fields?.basis ?? 'unstated') !== f.basis) return false;
    if (f.entry && !s.target.includes(f.entry.trim())) return false;
    if (f.channel && s.channel !== f.channel) return false;
    const held = isHeld(s);
    if (held && f.status !== 'spam' && f.status !== 'hidden') return false; // the "Likely spam" lane stays out of the normal views
    if (f.status) {
      const ok = f.status === 'spam' ? held : f.status === 'maybespam' ? s.spam?.level === 'maybe' && !s.hidden : f.status === 'hidden' ? s.hidden : f.status === 'escalated' ? !!s.escalated : f.status === 'dups' ? s.status === 'pending' && s.dups?.length > 0
        : f.status === 'appeal' ? !!s.appeal && s.status === 'pending' : f.status === 'mine' ? s.moderator === me.contributor : f.status === 'turn' ? s.inTurn : s.status === f.status;
      if (!ok) return false;
    }
    if (f.drive === '-' && s.drive) return false;
    if (f.drive && f.drive !== '-' && s.drive !== f.drive) return false;
    const a = ageDays(s.submitted);
    if (f.age === '7' && a >= 7) return false; if (f.age === '30' && (a < 7 || a > 30)) return false; if (f.age === '31' && a <= 30) return false;
    if (q && !`${s.id} ${s.text} ${s.name} ${s.contributor} ${s.target} ${s.fields?.reference ?? ''}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort((x, y) => {
    const a = x[S.sort], b = y[S.sort];
    if (typeof a === 'number' || typeof b === 'number') return ((a ?? 1e9) - (b ?? 1e9)) * S.dir;
    return String(a ?? '').localeCompare(String(b ?? '')) * S.dir;
  });
}
function renderSubs() {
  const rows = filteredSubs();
  const driveName = (id: string) => S.drives.find((d) => d.id === id)?.title ?? id;
  const th = (k: string, l: string) => `<th data-sort="${k}">${l}${S.sort === k ? (S.dir > 0 ? ' ↑' : ' ↓') : ''}</th>`;
  const allSel = rows.length > 0 && rows.every((s) => S.sel.has(s.id));
  $('[data-sub-table]').innerHTML = `<thead><tr><th><input type="checkbox" data-sel-all ${allSel ? 'checked' : ''} aria-label="Select all shown"></th>${th('place', '#')}${th('submitted', 'Age')}${th('kind', 'Kind')}<th>Basis</th>${th('target', 'Entry')}${th('channel', 'Via')}${th('name', 'From')}<th>Text</th>${th('status', 'Status')}<th>Sign-offs</th><th title="Community votes">Votes</th>${th('drive', 'Session')}<th></th></tr></thead><tbody>${
    rows.map((s) => `<tr class="${S.sel.has(s.id) ? 'sel' : ''}"><td><input type="checkbox" data-sel="${esc(s.id)}" ${S.sel.has(s.id) ? 'checked' : ''} aria-label="Select ${esc(s.id)}"></td>
      <td class="nowrap">${s.place ?? '—'}${s.inTurn ? ' <span class="turn" title="Your turn: one of the oldest items you can review">●</span>' : ''}</td>
      <td class="nowrap" title="${esc(s.submitted)}">${ageLabel(s.submitted)}${ageDays(s.submitted) >= 7 && s.status === 'pending' ? ' <span class="st rejected" title="Waiting more than a week">old</span>' : ''}</td><td>${esc(s.kind)}</td><td>${esc(BASIS[s.fields?.basis] ?? s.fields?.basis ?? '—')}</td>
      <td>${entryUrl(s.target) ? `<a href="${entryUrl(s.target)}" target="_blank" rel="noopener">${esc(s.target)}</a>` : esc(s.target)}</td><td>${esc(s.channel)}</td><td>${esc(s.name)}</td>
      <td class="ex">${esc(s.text.slice(0, 160))}${s.text.length > 160 ? '…' : ''}${s.note ? `<small>Note: ${esc(s.note)}</small>` : ''}</td>
      <td>${isHeld(s) ? `<span class="st rejected" title="${esc(spamWhy(s))}">likely spam</span>` : s.hidden ? st('hidden') : st(s.status)}${s.spam?.level === 'maybe' && !s.hidden && s.status === 'pending' ? ` <span class="st pending" title="${esc(spamWhy(s))}">spam?</span>` : ''}${s.escalated ? ' <span class="st partial">escalated</span>' : ''}${s.appeal && s.status === 'pending' ? ' <span class="st partial">2nd look</span>' : ''}${s.dups?.length && s.status === 'pending' ? ' <span class="st pending">similar?</span>' : ''}${s.files?.length ? ' 🖼' : ''}${s.applied ? `<br><small class="muted">${s.applied.state === 'applied' ? 'applied' : 'in pull request'}</small>` : ''}</td>
      <td class="nowrap" title="${s.signoffs.length} of ${S.needed} needed">${tallyLabel(s)}${s.mine ? `<br><small class="muted">you: ${esc(VOTE[s.mine])}</small>` : ''}</td>
      <td class="nowrap">▲${s.votes?.up ?? 0} ▼${s.votes?.down ?? 0}</td>
      <td>${s.drive ? esc(driveName(s.drive)) : '<span class="muted">—</span>'}</td><td><button class="b sm" data-open="${esc(s.id)}">${s.status === 'pending' && me.canSignOff && !s.mine && s.inTurn ? 'Review' : 'Open'}</button></td></tr>`).join('')
    || `<tr><td colspan="14" class="empty">Nothing matches these filters.</td></tr>`}</tbody>`;
  $('[data-sub-count]').textContent = `${rows.length} shown of ${S.items.length}`;
  const held = S.items.filter(isHeld).length; const note = $('[data-spam-note]');
  const fstat = $<HTMLFormElement>('[data-sub-filters]').elements.namedItem('status') as HTMLSelectElement;
  note.hidden = !held || fstat.value === 'spam';
  note.innerHTML = held ? `<b>${held} held as likely spam</b>, outside the queue (no reply was sent). <button class="b sm" data-show-spam>Review them</button>` : '';
  $('[data-show-spam]', note)?.addEventListener('click', () => { fstat.value = 'spam'; renderSubs(); });
  const bulk = $('[data-bulk]'); bulk.hidden = S.sel.size === 0; $('[data-bulk-n]').textContent = `${S.sel.size} selected`;
}
function subDrawer(s: Any) {
  const f = s.fields ?? {};
  const body = openDrawer(`<h2>${esc(s.kind)} on ${esc(s.target)}</h2>
    <div class="meta">${st(s.status)} <span>${esc(s.id)}</span> · <span>${esc(s.name)}</span> · <span>${esc(s.channel)}</span> · <span>${when(s.submitted)}</span>${entryUrl(s.target) ? ` · <a href="${entryUrl(s.target)}" target="_blank" rel="noopener">Open entry</a>` : ''}</div>
    <div class="full">${esc(s.text)}</div>
    ${Object.keys(f).length ? `<dl class="muted small">${Object.entries(f).map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(k === 'basis' ? BASIS[v as string] ?? v : v)}</div>`).join('')}</dl>` : ''}
    ${(s.links ?? []).length ? `<p>${s.links.map((l: string, i: number) => `<a href="${esc(l)}" target="_blank" rel="noopener nofollow">Link ${i + 1}</a>`).join(' · ')}</p>` : ''}
    ${fileList(s.files)}
    <p class="muted small">Queue place: ${s.place ?? '—'} · Community votes ▲${s.votes?.up ?? 0} ▼${s.votes?.down ?? 0}${s.moderator ? ` · Moderator: ${esc(S.deciders[s.moderator]?.name ?? s.moderator)}` : ''}</p>
    ${s.escalated ? `<p class="notice"><b>Escalated to the super admin</b> (${when(s.escalated.at)}): ${esc(s.escalated.reason)}</p>` : ''}
    ${s.appeal ? `<div class="panel"><b>Second look asked</b> ${when(s.appeal.at)}<div class="full">${esc(s.appeal.text)}</div>${fileList(s.appeal.files)}<p class="muted small">Reviewers who decided the first round do not sign off this one.</p></div>` : ''}
    ${s.duplicateOf ? `<p class="notice">Joined as a duplicate of <a href="#submissions" data-goto="${esc(s.duplicateOf)}">${esc(s.duplicateOf)}</a>.</p>` : ''}
    ${s.status === 'pending' && s.dups?.length && (me.canSignOff || me.canManage) ? `<div class="panel"><b>Possible duplicates</b> <span class="muted small">one confirmation from a reviewer or moderator is enough</span>
      <ul>${s.dups.map((d: Any) => { const o = S.items.find((x) => x.id === d.id); return `<li><b>${esc(d.id)}</b> · ${Math.round(d.score * 100)}% · ${esc(d.why.join(', '))}${o ? `<br><small class="muted">${esc(o.text.slice(0, 200))}</small>` : ''}<br><button class="b sm" data-dup-of="${esc(d.id)}">Join into ${esc(d.id)}</button></li>`; }).join('')}</ul>
      <button class="b sm" data-not-dup>Not a duplicate</button></div>` : ''}
    ${s.status === 'pending' && (me.canSignOff || me.canManage) && !s.dups?.length ? `<details class="panel"><summary>Mark as a duplicate of another item</summary><form data-dup-form><label>Earlier item id<input name="of" required pattern="[A-Za-z0-9_-]{1,40}"></label><label>Note<input name="note" required minlength="3" maxlength="500"></label><button class="b sm">Join</button></form></details>` : ''}
    ${s.decidedAt ? `<p class="muted small">Decided ${when(s.decidedAt)}${s.decidedBy ? ` by ${esc(S.deciders[s.decidedBy]?.name ?? s.decidedBy)}` : ''}</p>` : ''}
    ${s.spam && (s.spam.level !== 'ok' || s.spam.released) ? `<div class="panel"><b>Spam check: ${s.spam.released ? 'released as not spam' : s.spam.level === 'spam' ? 'likely spam' : 'possible spam'}</b> <span class="muted small">${esc(spamWhy(s))}</span>
      ${s.spam.ai ? `<p class="muted small">AI: selling ${Math.round(s.spam.ai.selling * 100)}% · on topic ${Math.round(s.spam.ai.onTopic * 100)}% · abusive ${Math.round(s.spam.ai.abusive * 100)}% · no real content ${Math.round(s.spam.ai.meaningless * 100)}%</p>` : '<p class="muted small">Checked by the rules only.</p>'}
      ${me.canManage && s.status === 'pending' && !s.spam.released ? `<div class="btns"><button class="b danger" data-spam="confirm">Spam: not accepted, block sender</button><button class="b" data-spam="release">Not spam: back into the queue</button></div>` : ''}</div>` : ''}
    ${s.hidden && !isHeld(s) ? `<p class="notice">Hidden${s.hiddenNote ? `: ${esc(s.hiddenNote)}` : ''}</p>` : ''}
    <h3>Reviewer sign-offs <small class="muted">${s.signoffs.length} so far · ${S.needed} agreeing decide it</small></h3>
    ${s.signoffs.length ? `<ul class="signoffs">${s.signoffs.map((x: Any) => `<li><b>${esc(S.deciders[x.by]?.name ?? x.by)}</b>: ${esc(VOTE[x.v])} · <span class="muted">${esc(x.note)}</span></li>`).join('')}</ul>` : '<p class="muted small">No sign-offs yet.</p>'}
    ${s.status === 'pending' && !s.hidden && me.canSignOff && s.contributor === me.contributor ? '<p class="muted small">This is your own submission, so other reviewers sign it off.</p>' : ''}
    ${s.status === 'pending' && !s.hidden && me.canSignOff && (s.pastReviewers ?? []).includes(me.contributor) ? '<p class="muted small">You decided the first round, so other reviewers take the second look.</p>' : ''}
    ${s.status === 'pending' && !s.hidden && me.canSignOff && s.contributor !== me.contributor && !s.inTurn && !s.mine ? `<p class="notice">First in, first out: this is not in your turn yet. Review the ${S.turnWindow} oldest items first, or sign it off inside a review session.</p>` : ''}
    ${s.status === 'pending' && !s.hidden && me.canSignOff && s.contributor !== me.contributor && !(s.pastReviewers ?? []).includes(me.contributor) ? `<form data-signoff>
      <div class="radio">${Object.entries(VOTE).map(([v, l]) => `<label><input type="radio" name="vote" value="${v}" ${s.mine === v ? 'checked' : ''} required> ${l}</label>`).join('')}</div>
      <label>Your reason (shown publicly with the decision)<textarea name="note" required minlength="3" maxlength="1000" placeholder="e.g. Checked against Bhagavad Gita 2.47; the wording is corrected."></textarea></label>
      ${S.drives.length ? `<label>In review session (optional)<select name="drive"><option value="">—</option>${S.drives.map((d) => `<option value="${esc(d.id)}" ${s.drive === d.id ? 'selected' : ''}>${esc(d.title)} · ${day(d.start)}</option>`).join('')}</select></label>` : ''}
      <div><button class="b primary">${s.mine ? 'Change my sign-off' : 'Sign off'}</button></div></form>` : ''}
    ${me.canOverride ? `<details class="panel"><summary><b>Super admin override</b> <span class="muted small">decide now, without ${S.needed} sign-offs</span></summary><form data-override>
      <div class="radio">${[['accepted', 'Accept'], ['partial', 'Partly accept'], ['rejected', 'Not accepted']].map(([v, l]) => `<label><input type="radio" name="status" value="${v}" ${s.status === v ? 'checked' : ''} required> ${l}</label>`).join('')}</div>
      <label>Public note<textarea name="note" required minlength="3" maxlength="1000">${esc(s.note ?? '')}</textarea></label>
      <div><button class="b primary">Save decision</button></div></form></details>` : ''}
    <div class="btns">
      ${me.canManage ? `<button class="b ${s.hidden ? '' : 'danger'}" data-hide="${s.hidden ? '0' : '1'}">${s.hidden ? 'Unhide' : 'Hide (spam or abuse)'}</button>` : ''}
      ${me.canBlock ? `<button class="b danger" data-block>Block this person</button>` : ''}
      ${me.canPurge ? `<button class="b danger" data-purge>Purge this person</button>` : ''}
    </div>
    <details class="panel"><summary><b>History</b> <span class="muted small">${(s.history ?? []).length} steps</span></summary>
      <ol class="hist small">${(s.history ?? []).map((h: Any) => `<li><span class="muted">${when(h.at)}</span> · <b>${esc(h.by === 'system' ? 'system' : S.deciders[h.by]?.name ?? (h.by === s.contributor ? s.name : h.by))}</b> · ${esc(h.action)}${h.note ? ` · ${esc(h.note)}` : ''}</li>`).join('')}</ol></details>`);
  const done = async (msg: string) => { toast(msg); closeDrawer(); await afterDecide(); };
  $('[data-signoff]', body)?.addEventListener('submit', async (e) => {
    e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target as HTMLFormElement)) as Record<string, string>;
    try { const r = await api('submissions', { op: 'signoff', ids: [s.id], vote: fd.vote, note: fd.note, ...(fd.drive ? { drive: fd.drive } : {}) }); await done(r.decided.length ? `Signed off. That was the ${S.needed}th: decided as ${r.decided[0].status}.` : 'Signed off'); } catch (err) { fail(err); }
  });
  $('[data-override]', body)?.addEventListener('submit', async (e) => {
    e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target as HTMLFormElement)) as Record<string, string>;
    try { await api('submissions', { op: 'decide', ids: [s.id], status: fd.status, note: fd.note }); await done('Decision saved'); } catch (err) { fail(err); }
  });
  $('[data-hide]', body)?.addEventListener('click', async (e) => {
    const hide = (e.currentTarget as HTMLElement).dataset.hide === '1'; const note = prompt(hide ? 'Why hide it? (logged)' : 'Why unhide it? (logged)'); if (!note || note.trim().length < 3) return;
    try { await api('submissions', { op: 'hide', ids: [s.id], hidden: hide, note }); await done(hide ? 'Hidden' : 'Unhidden'); } catch (err) { fail(err); }
  });
  $$('[data-spam]', body).forEach((b) => b.addEventListener('click', async () => {
    const action = b.dataset.spam as 'confirm' | 'release';
    const note = action === 'confirm' ? 'Spam (confirmed by a moderator)' : 'Checked: not spam';
    if (action === 'confirm' && !confirm(`Mark ${s.id} as spam? It is set to not accepted and the sender is blocked (unless they hold a role). No email is sent.`)) return;
    try { const r = await api('submissions', { op: 'spam', ids: [s.id], action, note }); await done(action === 'confirm' ? `Spam confirmed${r.blocked.length ? ', sender blocked' : ''}` : 'Released into the queue'); } catch (err) { fail(err); }
  }));
  $$('[data-dup-of]', body).forEach((b) => b.addEventListener('click', async () => {
    const note = prompt(`Join ${s.id} into ${b.dataset.dupOf}? Note (logged, shown to the contributor):`, 'Says the same as an earlier suggestion.'); if (!note || note.trim().length < 3) return;
    try { await api('submissions', { op: 'duplicate', id: s.id, of: b.dataset.dupOf, note }); await done('Joined as a duplicate'); } catch (err) { fail(err); }
  }));
  $('[data-not-dup]', body)?.addEventListener('click', async () => {
    try { await api('submissions', { op: 'duplicate', id: s.id, of: null, note: 'Checked: not a duplicate' }); await done('Marked as not a duplicate'); } catch (err) { fail(err); }
  });
  $('[data-dup-form]', body)?.addEventListener('submit', async (e) => {
    e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target as HTMLFormElement)) as Record<string, string>;
    try { await api('submissions', { op: 'duplicate', id: s.id, of: fd.of.trim(), note: fd.note }); await done('Joined as a duplicate'); } catch (err) { fail(err); }
  });
  $('[data-goto]', body)?.addEventListener('click', () => { const o = S.items.find((x) => x.id === $('[data-goto]', body).dataset.goto); if (o) subDrawer(o); });
  $('[data-block]', body)?.addEventListener('click', () => personAction('block', s.contributor, s.name).catch(fail));
  $('[data-purge]', body)?.addEventListener('click', () => personAction('purge', s.contributor, s.name).catch(fail));
}
/** Block or purge a person, after a reason and (for purge) a typed confirmation. */
async function personAction(op: 'block' | 'unblock' | 'purge', contributor: string, name: string) {
  const what = { block: `Block ${name}? They are signed out and cannot sign in, submit or vote until unblocked.`, unblock: `Unblock ${name}?`, purge: `Purge ${name}? This deletes their account, every submission, nomination, role and profile. It cannot be undone.` }[op];
  const note = prompt(`${what}\n\nReason (logged):`); if (!note || note.trim().length < 3) return;
  if (op === 'purge' && prompt('Type PURGE to confirm') !== 'PURGE') return;
  const r = await api('people', { op, contributor, note });
  toast(op === 'purge' ? `Purged: ${r.submissions} submission(s) removed` : op === 'block' ? 'Blocked' : 'Unblocked'); closeDrawer();
  if (location.hash === '#people') await loadPeople(); else if (location.hash === '#submissions' || !location.hash) await loadSubs();
}
let afterDecide = async () => { await loadSubs(); };
function wireSubs() {
  const f = $<HTMLFormElement>('[data-sub-filters]');
  f.addEventListener('input', renderSubs); f.addEventListener('submit', (e) => e.preventDefault());
  $$('[data-scope]').forEach((b) => b.addEventListener('click', () => { S.scope = b.dataset.scope!; $$('[data-scope]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); loadSubs().catch(fail); }));
  const table = $('[data-sub-table]');
  table.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const sort = t.closest<HTMLElement>('th[data-sort]'); if (sort) { const k = sort.dataset.sort!; S.dir = S.sort === k ? -S.dir : 1; S.sort = k; renderSubs(); return; }
    const open = t.closest<HTMLElement>('[data-open]'); if (open) { const s = S.items.find((x) => x.id === open.dataset.open); if (s) { afterDecide = loadSubs; subDrawer(s); } }
  });
  table.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.matches('[data-sel-all]')) filteredSubs().forEach((s) => (t.checked ? S.sel.add(s.id) : S.sel.delete(s.id)));
    else if (t.dataset.sel) t.checked ? S.sel.add(t.dataset.sel) : S.sel.delete(t.dataset.sel);
    renderSubs();
  });
  $('[data-bulk-assign]').addEventListener('click', async () => {
    const drive = $<HTMLSelectElement>('[data-bulk-drive]').value; if (!drive) return toast('Plan a review session first', true);
    try { const r = await api('submissions', { op: 'assign', ids: [...S.sel], drive }); toast(`${r.assigned.length} added to the session agenda`); await loadSubs(); } catch (e) { fail(e); }
  });
  $('[data-bulk-signoff]').addEventListener('click', async () => {
    const vote = $<HTMLSelectElement>('[data-bulk-vote]').value; const note = $<HTMLInputElement>('[data-bulk-note]').value.trim();
    if (note.length < 3) return toast('Write your reason', true);
    if (!confirm(`Sign off ${S.sel.size} submission(s) as "${VOTE[vote]}" with this reason?\n\n${note}`)) return;
    try { const r = await api('submissions', { op: 'signoff', ids: [...S.sel], vote, note }); toast(`${r.signed.length} signed off${r.decided.length ? `, ${r.decided.length} now decided` : ''}`); $<HTMLInputElement>('[data-bulk-note]').value = ''; await loadSubs(); } catch (e) { fail(e); }
  });
  $$('[data-bulk-spam]').forEach((b) => b.addEventListener('click', async () => {
    const action = b.dataset.bulkSpam as 'confirm' | 'release';
    const ids = [...S.sel].filter((i) => S.items.find((y) => y.id === i)?.status === 'pending');
    if (!ids.length) return toast('Select items waiting for review', true);
    if (!confirm(action === 'confirm' ? `Mark ${ids.length} item(s) as spam? They are set to not accepted and their senders blocked (except people with a role). No emails are sent.` : `Put ${ids.length} item(s) back into the review queue as not spam?`)) return;
    try { const r = await api('submissions', { op: 'spam', ids, action, note: action === 'confirm' ? 'Spam (confirmed by a moderator)' : 'Checked: not spam' }); toast(action === 'confirm' ? `${r.done.length} marked as spam, ${r.blocked.length} sender(s) blocked` : `${r.done.length} released into the queue`); await loadSubs(); } catch (e) { fail(e); }
  }));
  $('[data-bulk-spamcheck]').addEventListener('click', async () => {
    const ids = [...S.sel].slice(0, 50);
    try { const r = await api('submissions', { op: 'spamcheck', ids }); const n = (l: string) => r.checked.filter((c: Any) => c.level === l).length; toast(`Checked ${r.checked.length}: ${n('spam')} held as likely spam, ${n('maybe')} possible, ${n('ok')} fine`); await loadSubs(); } catch (e) { fail(e); }
  });
  $('[data-bulk-hide]').addEventListener('click', async () => {
    const note = prompt(`Hide ${S.sel.size} submission(s)? Reason (logged):`); if (!note || note.trim().length < 3) return;
    try { const r = await api('submissions', { op: 'hide', ids: [...S.sel], hidden: true, note }); toast(`${r.done.length} hidden`); await loadSubs(); } catch (e) { fail(e); }
  });
}

/* ---------------- nominations ---------------- */
const N = { scope: 'open', items: [] as Any[], priv: false };
const VROLES = ['reviewer', 'moderator', 'marketeer'];
async function loadNoms() {
  const r = await api('nominations', { op: 'list', status: N.scope }); N.items = r.items; N.priv = !!r.canSeePrivate;
  $('[data-nom-hint]').textContent = N.priv ? 'Private email and phone are shown to the super admin only. Never paste them into public notes.'
    : 'Approve, ask for more information, or decline. The nominee gets an email with your note.';
  const ROLES = VROLES;
  $('[data-nom-list]').innerHTML = N.items.map((n) => `<article class="nom" data-nom="${esc(n.id)}">
    <div><header>${n.avatar ? `<img src="${esc(n.avatar)}" alt="" referrerpolicy="no-referrer">` : ''}<div><b>${esc(n.name)}</b> ${st(n.status)}<br><small class="muted">${esc(n.contributor)} · nominated ${day(n.submitted)}</small></div></header>
      <div>${n.roles.map((r: string) => `<span class="chip">${esc(r)}</span>`).join('')}</div>
      <p class="stmt">${esc(n.statement)}</p>
      <dl><dt>Languages</dt><dd>${esc((n.languages ?? []).join(', ') || '—')}</dd><dt>Availability</dt><dd>${esc(n.availability || '—')}</dd>
      <dt>Links</dt><dd>${(n.links ?? []).map((l: string) => `<a href="${esc(l)}" target="_blank" rel="noopener nofollow">${esc(l)}</a>`).join('<br>') || '—'}</dd>
      ${n.granted?.length ? `<dt>Granted</dt><dd>${esc(n.granted.join(', '))}</dd>` : ''}${n.note ? `<dt>Note sent</dt><dd>${esc(n.note)}</dd>` : ''}</dl>
      ${N.priv ? `<div class="priv"><b>Private (super admin only)</b><br>Email: ${n.email ? `<a href="mailto:${esc(n.email)}">${esc(n.email)}</a>` : '—'} · Phone: ${esc(n.phone ?? '—')}</div>` : ''}</div>
    <form class="act"><b>Decide</b>
      <div class="roles">${ROLES.map((r) => `<label><input type="checkbox" name="granted" value="${r}" ${n.roles.includes(r) || (r === 'moderator' && n.roles.includes('coordinator')) ? 'checked' : ''}> ${r}</label>`).join('')}</div>
      <label>Note to the nominee<textarea name="note" maxlength="1000" placeholder="Welcome! The next review session is…  /  Could you add a link to…">${''}</textarea></label>
      <div class="btns"><button class="b primary" value="approve">Approve</button><button class="b" value="needs-info">Needs info</button><button class="b danger" value="reject">Reject</button></div>
    </form></article>`).join('') || '<p class="muted panel">No nominations here.</p>';
}
function wireNoms() {
  $('[data-invite]').addEventListener('click', () => {
    const body = openDrawer(`<h2>Invite someone</h2><p class="muted">They get an email with a link. When they sign in with that email address, the roles are theirs. The invite lasts 30 days.</p>
      <form data-invite-form><label>Their email<input name="email" type="email" required autocomplete="off"></label>
      <div class="roles">${VROLES.map((r) => `<label><input type="checkbox" name="roles" value="${r}"> ${r}</label>`).join('')}</div>
      <label>Personal note (in the email)<textarea name="note" maxlength="500"></textarea></label><div><button class="b primary">Send invite</button></div></form>`);
    $('[data-invite-form]', body).addEventListener('submit', async (ev) => {
      ev.preventDefault(); const fd = new FormData(ev.target as HTMLFormElement); const roles = fd.getAll('roles');
      if (!roles.length) return toast('Tick at least one role', true);
      try { const r = await api('nominations', { op: 'invite', email: String(fd.get('email')), roles, note: String(fd.get('note') ?? '') }); toast(r.alreadySignedUp ? 'Roles granted and email sent' : 'Invite sent'); closeDrawer(); } catch (err) { fail(err); }
    });
  });
  $$('[data-nom-scope]').forEach((b) => b.addEventListener('click', () => { N.scope = b.dataset.nomScope!; $$('[data-nom-scope]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); loadNoms().catch(fail); }));
  $('[data-nom-list]').addEventListener('submit', async (e) => {
    e.preventDefault(); const form = e.target as HTMLFormElement; const action = ((e as SubmitEvent).submitter as HTMLButtonElement)?.value;
    const id = form.closest<HTMLElement>('[data-nom]')!.dataset.nom!; const fd = new FormData(form);
    const granted = fd.getAll('granted') as string[]; const note = String(fd.get('note') ?? '').trim();
    if (action !== 'approve' && note.length < 3) return toast('Write a note to the nominee', true);
    if (action === 'approve' && !granted.length) return toast('Tick at least one role to grant', true);
    try { const r = await api('nominations', { op: 'decide', id, action, granted, note }); toast(`Nomination ${r.status}`); await loadNoms(); api('overview').then(setBadges).catch(() => {}); } catch (err) { fail(err); }
  });
}

/* ---------------- people ---------------- */
const roleLabel = (r: string) => (r === 'platform-admin' ? 'Administrator' : r === 'data-steward' ? 'Data steward' : r[0].toUpperCase() + r.slice(1));
const P = { people: [] as Any[], isAdmin: false, canPurge: false, blocked: [] as Any[], role: '' };
async function peopleList() { const r = await api('people', { op: 'list' }); P.people = r.people; P.isAdmin = r.isAdmin; P.canPurge = r.canPurge; P.blocked = r.blocked ?? []; return P.people; }
async function loadPeople() { await peopleList(); renderPeople(); }
function renderPeople() {
  const box = $('[data-blocked]');
  if (box && P.isAdmin) box.innerHTML = `<h2>Blocked</h2>${P.blocked.length ? `<table class="t">${P.blocked.map((b) => `<tr><td>${esc(b.name)} <small class="muted">${esc(b.contributor)}</small></td><td><button class="b sm" data-unblock="${esc(b.contributor)}" data-name="${esc(b.name)}">Unblock</button></td></tr>`).join('')}</table>` : '<p class="muted">No one is blocked.</p>'}`;
  const counts = ['platform-admin', 'data-steward', 'moderator', 'reviewer', 'marketeer'].map((r) => [r, P.people.filter((p) => p.roles.includes(r)).length] as const);
  $('[data-people-roles]').innerHTML = `<button class="b" data-prole="" aria-pressed="${!P.role}">Everyone (${P.people.length})</button>` + counts.map(([r, n]) => `<button class="b" data-prole="${r}" aria-pressed="${P.role === r}">${roleLabel(r)}s (${n})</button>`).join('');
  const q = $<HTMLInputElement>('[data-people-q]').value.toLowerCase().trim();
  const rows = P.people.filter((p) => (!P.role || p.roles.includes(P.role)) && (!q || `${p.name} ${p.contributor} ${(p.languages ?? []).join(' ')}`.toLowerCase().includes(q)));
  $('[data-people-table]').innerHTML = `<thead><tr><th>Name</th><th>Roles</th><th>Languages</th><th>Joined</th><th class="num">Submissions</th><th class="num">Accepted</th><th class="num">Points</th><th></th></tr></thead><tbody>${
    rows.map((p) => `<tr><td><b>${esc(p.name)}</b><br><small class="muted">${esc(p.contributor)}</small></td>
      <td>${p.roles.map((r: string) => `<span class="chip">${esc(roleLabel(r))}${P.isAdmin ? ` <button class="b sm danger" style="min-height:0;padding:0 .3em" data-revoke="${esc(p.contributor)}" data-role="${esc(r)}" aria-label="Revoke ${esc(r)} from ${esc(p.name)}" title="Revoke">✕</button>` : ''}</span>`).join('')}</td>
      <td>${esc((p.languages ?? []).join(', '))}</td><td class="nowrap">${day(p.joined)}</td><td class="num">${p.submitted}</td><td class="num">${p.accepted}</td><td class="num">${p.points ?? 0}</td>
      <td class="nowrap">${P.isAdmin ? `<button class="b sm" data-pact="block" data-c="${esc(p.contributor)}" data-name="${esc(p.name)}">Block</button>` : ''}${P.canPurge ? ` <button class="b sm danger" data-pact="purge" data-c="${esc(p.contributor)}" data-name="${esc(p.name)}">Purge</button>` : ''}</td></tr>`).join('')
    || '<tr><td colspan="8" class="empty">No one yet.</td></tr>'}</tbody>`;
}
function wirePeople() {
  $('[data-add-padmin]').addEventListener('click', () => {
    const body = openDrawer(`<h2>Add staff</h2>
      <p class="muted"><b>Administrators</b> handle nominations and invites, grant volunteer roles, run review sessions and the marketing queue. <b>Data stewards</b> may purge people and handle deletion requests. Neither sees private email or phone numbers; only you can add or remove them. The person must have signed in once.</p>
      <form data-padmin-form><label>Role<select name="role"><option value="platform-admin">Administrator</option><option value="data-steward">Data steward</option></select></label>
      <label>Their sign-in email<input name="email" type="email" required autocomplete="off" /></label><label>Reason (logged, without the email)<textarea name="note" required minlength="3" maxlength="500"></textarea></label><div><button class="b primary">Add</button></div></form>`);
    $('[data-padmin-form]', body).addEventListener('submit', async (ev) => {
      ev.preventDefault(); const fd = new FormData(ev.target as HTMLFormElement);
      try { const r = await api('people', { op: 'grant-staff', role: String(fd.get('role')), email: String(fd.get('email')), note: String(fd.get('note')) }); toast(`${r.name} is now ${r.as}`); closeDrawer(); await loadPeople(); } catch (err) { fail(err); }
    });
  });
  $('[data-people-q]').addEventListener('input', renderPeople);
  $('[data-people-roles]').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-prole]'); if (b) { P.role = b.dataset.prole!; renderPeople(); } });
  $('[data-blocked]')?.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-unblock]'); if (b) personAction('unblock', b.dataset.unblock!, b.dataset.name!).catch(fail); });
  $('[data-people-table]').addEventListener('click', (e) => {
    const pa = (e.target as HTMLElement).closest<HTMLElement>('[data-pact]'); if (pa) { personAction(pa.dataset.pact as 'block' | 'purge', pa.dataset.c!, pa.dataset.name!).catch(fail); return; }
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-revoke]'); if (!b) return;
    const p = P.people.find((x) => x.contributor === b.dataset.revoke);
    const body = openDrawer(`<h2>Revoke ${esc(b.dataset.role)} from ${esc(p?.name)}</h2><p class="muted">The change is written to the audit log with your reason.</p>
      <form data-revoke-form><label>Reason (logged)<textarea name="note" required minlength="3" maxlength="500"></textarea></label><div><button class="b primary">Revoke role</button></div></form>`);
    $('[data-revoke-form]', body).addEventListener('submit', async (ev) => {
      ev.preventDefault(); const note = String(new FormData(ev.target as HTMLFormElement).get('note'));
      try { await api('people', { op: 'revoke', contributor: b.dataset.revoke, role: b.dataset.role, note }); toast('Role revoked'); closeDrawer(); await loadPeople(); } catch (err) { fail(err); }
    });
  });
}

/* ---------------- drives ---------------- */
const D = { drives: [] as Any[], names: {} as Any };
let pendingAgenda = '';
const localInput = (iso: string) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
async function loadDrives() {
  $('[data-drive-title]').textContent = me.canManage ? 'Review sessions' : 'My review sessions';
  const r = await api('drives', { op: 'list' }); D.drives = r.drives; D.names = r.names;
  const nm = (c: string) => esc(D.names[c]?.name ?? c);
  $('[data-drive-table]').innerHTML = `<thead><tr><th>Start</th><th>Title</th><th>Kind</th><th>Moderator</th><th class="num">Reviewers</th><th class="num">On agenda</th><th>Status</th><th></th></tr></thead><tbody>${
    D.drives.map((d) => `<tr><td class="nowrap">${when(d.start)}<br><small class="muted">${d.durationMin} min</small></td><td><b>${esc(d.title)}</b>${d.zoomUrl ? `<br><a href="${esc(d.zoomUrl)}" target="_blank" rel="noopener">Zoom link</a>` : ''}</td>
      <td>${esc(d.kind)}</td><td>${nm(d.coordinator)}</td><td class="num">${d.reviewers.length}</td><td class="num">${d.targets.length}</td><td>${st(d.status)}</td>
      <td class="nowrap"><button class="b sm" data-agenda-id="${esc(d.id)}">Agenda</button>${me.canManage ? ` <button class="b sm" data-edit="${esc(d.id)}">Edit</button>${d.status === 'planned' ? ` <button class="b sm" data-done="${esc(d.id)}">Mark done</button>` : ''}` : ''}</td></tr>`).join('')
    || `<tr><td colspan="8" class="empty">${me.canManage ? 'No sessions yet. Plan the weekly review session.' : 'You have not been invited to a review session yet. You can still review from the queue.'}</td></tr>`}</tbody>`;
  const want = pendingAgenda || (!me.canManage && D.drives.find((d) => d.status === 'planned')?.id) || '';
  pendingAgenda = '';
  if (want) await showAgenda(want); else $('[data-agenda]').hidden = true;
}
async function driveForm(d?: Any) {
  const people = me.canManage ? await peopleList().catch(() => [] as Any[]) : [];
  const coords = people.filter((p) => p.roles.includes('moderator'));
  if (!coords.some((p) => p.contributor === me.contributor)) coords.unshift({ contributor: me.contributor, name: `${me.name} (you)` });
  const reviewers = people.filter((p) => p.roles.includes('reviewer'));
  const start = d ? localInput(d.start) : localInput(new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 11) + '13:30:00.000Z');
  const body = openDrawer(`<h2>${d ? 'Edit review session' : 'New review session'}</h2>
    <form data-drive-form>
      <div class="row"><label>Kind<select name="kind"><option value="discussion-drive" ${d?.kind !== 'bootcamp' ? 'selected' : ''}>Weekly review session</option><option value="bootcamp" ${d?.kind === 'bootcamp' ? 'selected' : ''}>Bootcamp (training)</option></select></label>
      <label>Status<select name="status">${['planned', 'done', 'cancelled'].map((s) => `<option ${d?.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label></div>
      <label>Title<input name="title" required minlength="3" maxlength="120" value="${esc(d?.title ?? '')}" placeholder="Weekly review session, 6 December"></label>
      <div class="row"><label>Start (your time zone)<input type="datetime-local" name="start" required value="${start}"></label>
      <label>Duration (minutes)<input type="number" name="durationMin" min="15" max="600" step="15" value="${d?.durationMin ?? 90}"></label></div>
      <label>Zoom link<input type="url" name="zoomUrl" value="${esc(d?.zoomUrl ?? '')}" placeholder="https://zoom.us/j/…"></label>
      <label>Moderator<select name="coordinator">${coords.map((p) => `<option value="${esc(p.contributor)}" ${(d?.coordinator ?? me.contributor) === p.contributor ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <fieldset style="border:0;padding:0;margin:0"><legend class="small muted"><b>Invited reviewers</b></legend><div class="pick">${reviewers.map((p) => `<label><input type="checkbox" name="reviewers" value="${esc(p.contributor)}" ${d?.reviewers?.includes(p.contributor) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('') || '<span class="muted">No reviewers yet. Approve nominations or invite people first.</span>'}</div></fieldset>
      <label>Agenda: submission ids or entry slugs, one per line<textarea name="targets" rows="5" placeholder="a1b2c3d4&#10;dictionary/dharma&#10;facts/aryan-invasion">${esc((d?.targets ?? []).join('\n'))}</textarea></label>
      <label>Notes<textarea name="notes" maxlength="2000">${esc(d?.notes ?? '')}</textarea></label>
      <div><button class="b primary">${d ? 'Save changes' : 'Create session'}</button></div>
    </form>`);
  $('[data-drive-form]', body).addEventListener('submit', async (e) => {
    e.preventDefault(); const fd = new FormData(e.target as HTMLFormElement);
    const payload = {
      op: 'save', ...(d ? { id: d.id } : {}), kind: fd.get('kind'), status: fd.get('status'), title: String(fd.get('title')).trim(),
      start: new Date(String(fd.get('start'))).toISOString(), durationMin: Number(fd.get('durationMin')), zoomUrl: String(fd.get('zoomUrl') ?? '').trim(),
      coordinator: fd.get('coordinator'), reviewers: fd.getAll('reviewers'),
      targets: String(fd.get('targets') ?? '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean), notes: String(fd.get('notes') ?? '').trim() || undefined,
    };
    try { const r = await api('drives', payload); toast(d ? 'Drive saved' : 'Drive created'); closeDrawer(); pendingAgenda = r.drive.id; await loadDrives(); } catch (err) { fail(err); }
  });
}
async function showAgenda(id: string) {
  const r = await api('drives', { op: 'agenda', id }); const d = r.drive; const box = $('[data-agenda]'); box.hidden = false;
  const items = r.items as Any[];
  const nm = (c: string) => r.names[c]?.name ?? c;
  const open = items.filter((i) => i.status === 'pending' || i.status === 'open').length;
  box.innerHTML = `<header class="vh" style="margin-bottom:.4em"><h2 style="margin:0 auto 0 0">Agenda: ${esc(d.title)}</h2>
      <div class="agenda-x"><button class="b sm" data-x="md">Copy Markdown</button><button class="b sm" data-x="wa">Copy for WhatsApp</button><button class="b sm" data-x="csv">Download CSV</button></div></header>
    <p class="muted">${when(d.start)} · ${d.durationMin} min · ${esc(d.kind)} · moderator ${esc(nm(d.coordinator))} · ${d.reviewers.length} reviewers · ${open} open of ${items.length}${d.zoomUrl ? ` · <a href="${esc(d.zoomUrl)}" target="_blank" rel="noopener">Join Zoom</a>` : ''}</p>
    ${d.notes ? `<p class="full">${esc(d.notes)}</p>` : ''}
    <div class="table-wrap"><table class="t"><thead><tr><th>#</th><th>Item</th><th>Kind</th><th>Basis</th><th>Summary</th><th>Status</th><th></th></tr></thead><tbody>${
      items.map((it, i) => `<tr><td class="num">${i + 1}</td><td>${it.type === 'entry' ? `<a href="/${esc(it.id)}#talk" target="_blank" rel="noopener">${esc(it.id)}</a>` : `<b>${esc(it.id)}</b><br><small class="muted">${esc(it.target)}</small>`}</td>
        <td>${it.type === 'entry' ? 'entry' : esc(it.kind)}</td><td>${esc(BASIS[it.basis] ?? it.basis ?? '')}</td>
        <td class="ex">${it.type === 'entry' ? `${it.open} open of ${it.total} submissions` : esc(it.text)}${it.note ? `<small>Note: ${esc(it.note)}</small>` : ''}</td>
        <td>${st(it.status)}</td><td>${it.type === 'submission' && it.status !== 'missing' ? `<button class="b sm" data-agenda-decide="${esc(it.id)}">${it.status === 'pending' ? 'Decide' : 'Open'}</button>` : it.type === 'entry' && it.open ? `<a class="b sm" href="#submissions" data-entry-filter="${esc(it.id)}">Queue</a>` : ''}</td></tr>`).join('')
      || '<tr><td colspan="7" class="empty">Nothing on the agenda. Assign submissions from the queue or edit the drive.</td></tr>'}</tbody></table></div>`;
  const md = () => [`## ${d.title}`, `${when(d.start)} · ${d.durationMin} min · ${d.kind}`, d.zoomUrl ? `Zoom: ${d.zoomUrl}` : null, '',
    ...items.map((it, i) => it.type === 'entry' ? `${i + 1}. **${it.id}**: ${it.open} open submissions (https://sanatanfacts.online/${it.id}#talk)` : `${i + 1}. **${it.id}** (${it.kind}, ${it.target}) [${it.status}]: ${it.text.replace(/\s+/g, ' ').slice(0, 160)}`)].filter((x) => x !== null).join('\n');
  const wa = () => [`*${d.title}*`, `${when(d.start)} · ${d.durationMin} min`, d.zoomUrl ? `Zoom: ${d.zoomUrl}` : null, '', '*Agenda*',
    ...items.map((it, i) => it.type === 'entry' ? `${i + 1}. ${it.id}: ${it.open} open · https://sanatanfacts.online/${it.id}#talk` : `${i + 1}. ${it.id} · ${it.kind} on ${it.target} · ${it.status}`)].filter((x) => x !== null).join('\n');
  $$('[data-x]', box).forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.x === 'md') copy(md()); else if (b.dataset.x === 'wa') copy(wa());
    else download(`agenda-${d.id}.csv`, toCsv(items.map((it, i) => ({ n: i + 1, type: it.type, id: it.id, target: it.target, kind: it.kind ?? '', basis: it.basis ?? '', status: it.status, open: it.open ?? '', summary: it.text ?? '', note: it.note ?? '' }))));
  }));
  $$('[data-agenda-decide]', box).forEach((b) => b.addEventListener('click', async () => {
    const list = await api('submissions', { op: 'list', scope: 'all' }).catch(() => null);
    const s = list?.items.find((x: Any) => x.id === b.dataset.agendaDecide);
    if (!s) return toast('Could not load that submission', true);
    S.drives = list.drives; S.deciders = list.deciders; afterDecide = () => showAgenda(id); subDrawer({ ...s, drive: s.drive ?? id });
  }));
  $$('[data-entry-filter]', box).forEach((a) => a.addEventListener('click', () => { setTimeout(() => { const inp = $<HTMLInputElement>('[data-sub-filters] [name=entry]'); inp.value = a.dataset.entryFilter!; renderSubs(); }, 300); }));
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function wireDrives() {
  $('[data-new-drive]').addEventListener('click', () => driveForm().catch(fail));
  $('[data-drive-table]').addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    const ag = t.closest<HTMLElement>('[data-agenda-id]'); if (ag) return showAgenda(ag.dataset.agendaId!).catch(fail);
    const ed = t.closest<HTMLElement>('[data-edit]'); if (ed) return driveForm(D.drives.find((d) => d.id === ed.dataset.edit)).catch(fail);
    const dn = t.closest<HTMLElement>('[data-done]');
    if (dn) {
      const d = D.drives.find((x) => x.id === dn.dataset.done); if (!d || !confirm(`Mark "${d.title}" as done?`)) return;
      try { await api('drives', { op: 'save', ...d, zoomUrl: d.zoomUrl ?? '', status: 'done' }); toast('Drive marked done'); await loadDrives(); } catch (err) { fail(err); }
    }
  });
}

/* ---------------- reports ---------------- */
let R: Any = null;
async function loadReports() {
  R = await api('reports', { weeks: Number($<HTMLSelectElement>('[data-rep-weeks]').value) });
  const panel = (key: string, title: string, inner: string, wide = false) => `<section class="panel${wide ? ' wide' : ''}"><header><h2>${title}</h2><button class="b sm" data-csv="${key}">CSV</button></header>${inner}</section>`;
  const w = R.weekly as Any[];
  const table = (rows: Any[], cols: [string, string, boolean?][]) => `<div class="table-wrap"><table class="t"><thead><tr>${cols.map(([, l, n]) => `<th class="${n ? 'num' : ''}">${l}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map(([k, , n]) => `<td class="${n ? 'num' : ''}">${esc(r[k])}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="empty">Nothing yet.</td></tr>`}</tbody></table></div>`;
  const dt = R.decisionTime;
  $('[data-reports]').innerHTML = [
    panel('weekly', 'Submissions per week by status and kind',
      `<div class="two"><div>${stackedBars(w.map((x) => x.week), (R.statuses as string[]).map((s) => ({ label: s, color: STATUS_C[s], values: w.map((x) => x[s]) })), { title: 'Submissions per week by status' })}</div>
       <div>${stackedBars(w.map((x) => x.week), (R.kinds as string[]).map((k, i) => ({ label: k, color: PALETTE[i], values: w.map((x) => x[k]) })), { title: 'Submissions per week by kind' })}</div></div>`, true),
    panel('basis', 'Basis mix', hbars((R.basis as Any[]).map((b) => ({ label: BASIS[b.basis] ?? b.basis, value: b.total, sub: `${b.accepted} accepted or partly` })), { title: 'Submissions by basis' })),
    panel('entries', 'Top entries by open submissions', hbars((R.entries as Any[]).slice(0, 12).map((e) => ({ label: e.target, value: e.open, sub: `${e.total} total` })), { title: 'Open submissions per entry', color: 'var(--s2)' })),
    panel('contributors', 'Top contributors', table((R.contributors as Any[]).slice(0, 12), [['name', 'Name'], ['total', 'Total', true], ['accepted', 'Accepted', true], ['partial', 'Partly', true], ['rejected', 'Not acc.', true], ['pending', 'Pending', true]])),
    panel('funnel', 'Nomination funnel', hbars(Object.entries(R.funnel as Record<string, number>).map(([k, v]) => ({ label: k, value: v })), { title: 'Nominations by stage', color: 'var(--s3)' })
      + `<div style="margin-top:.8em">${table(R.byRole, [['role', 'Role'], ['asked', 'Asked for', true], ['granted', 'Granted', true]])}</div>`),
    panel('throughput', 'Drive throughput', table(R.throughput, [['start', 'Date'], ['title', 'Drive'], ['status', 'Status'], ['reviewers', 'Reviewers', true], ['targets', 'On agenda', true], ['decided', 'Decided', true], ['perHour', 'Per hr', true]])),
    panel('decisionTime', 'Time from submission to decision',
      `<div class="stat-row"><div><b>${dt.decisions}</b><span>decisions</span></div><div><b>${(dt.medianHours / 24).toFixed(1)} d</b><span>median</span></div><div><b>${(dt.p90Hours / 24).toFixed(1)} d</b><span>90th percentile</span></div><div><b>${(dt.meanHours / 24).toFixed(1)} d</b><span>mean</span></div></div>`
      + hbars((dt.dist as Any[]).map((x) => ({ label: x.bucket, value: x.decisions })), { title: 'Decisions by time taken' })),
  ].join('');
}
function wireReports() {
  $('[data-rep-weeks]').addEventListener('change', () => loadReports().catch(fail));
  $('[data-reports]').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-csv]'); if (!b || !R) return;
    const k = b.dataset.csv!; const stamp = new Date().toISOString().slice(0, 10);
    const rows = k === 'funnel' ? [...Object.entries(R.funnel).map(([stage, n]) => ({ stage, count: n })), ...R.byRole.map((r: Any) => ({ stage: `role:${r.role}`, asked: r.asked, granted: r.granted }))]
      : k === 'decisionTime' ? [{ decisions: R.decisionTime.decisions, medianHours: R.decisionTime.medianHours, p90Hours: R.decisionTime.p90Hours, meanHours: R.decisionTime.meanHours }, ...R.decisionTime.dist]
      : R[k];
    download(`sanatanfacts-${k}-${stamp}.csv`, toCsv(rows));
  });
}

/* ---------------- audit ---------------- */
let A: Any = null; let auditT: number | undefined;
async function loadAudit() {
  const f = Object.fromEntries(new FormData($<HTMLFormElement>('[data-audit-filters]'))) as Record<string, string>;
  A = await api('audit', { action: f.action ?? '', actor: f.actor ?? '', q: f.q ?? '' });
  const form = $<HTMLFormElement>('[data-audit-filters]');
  const sa = form.elements.namedItem('action') as HTMLSelectElement, sb = form.elements.namedItem('actor') as HTMLSelectElement;
  const prefixes = [...new Set((A.actions as string[]).flatMap((a) => [a.split('.')[0] + '.', a]))].sort();
  sa.innerHTML = '<option value="">All</option>' + prefixes.map((a) => `<option value="${esc(a)}" ${a === f.action ? 'selected' : ''}>${esc(a.endsWith('.') ? `${a.slice(0, -1)} (all)` : a)}</option>`).join('');
  sb.innerHTML = '<option value="">Anyone</option>' + Object.entries(A.names as Record<string, Any>).map(([c, n]) => `<option value="${esc(c)}" ${c === f.actor ? 'selected' : ''}>${esc(n.name)}</option>`).join('');
  $('[data-audit-table]').innerHTML = `<thead><tr><th>When</th><th>Who</th><th>Action</th><th>Subject</th><th>Note</th></tr></thead><tbody>${
    (A.entries as Any[]).map((e) => `<tr><td class="nowrap">${when(e.ts)}</td><td>${esc(A.names[e.actor]?.name ?? e.actor)}</td><td><code>${esc(e.action)}</code></td><td>${esc(e.subject)}</td><td class="ex">${esc(e.note ?? '')}</td></tr>`).join('')
    || '<tr><td colspan="5" class="empty">No entries.</td></tr>'}</tbody>`;
  $('[data-audit-count]').innerHTML = `${A.entries.length} shown of ${A.total} · <button class="b sm" data-audit-csv>CSV</button>`;
  $('[data-audit-csv]').addEventListener('click', () => download(`sanatanfacts-audit-${new Date().toISOString().slice(0, 10)}.csv`, toCsv((A.entries as Any[]).map((e) => ({ ...e, actorName: A.names[e.actor]?.name ?? '' })), ['ts', 'actor', 'actorName', 'action', 'subject', 'note'])));
}
function wireAudit() {
  const f = $<HTMLFormElement>('[data-audit-filters]');
  f.addEventListener('submit', (e) => e.preventDefault());
  f.addEventListener('input', () => { clearTimeout(auditT); auditT = window.setTimeout(() => loadAudit().catch(fail), 250); });
}

/* ---------------- start ---------------- */
/* ---------------- files (private Blob store) ---------------- */
type FileRef = { path: string; name: string; type: string; size: number };
async function uploadFiles(input: HTMLInputElement | null, area: 'ideas' | 'proofs' | 'kit'): Promise<FileRef[]> {
  const files = [...(input?.files ?? [])];
  if (!files.length) return [];
  const { upload } = await import('@vercel/blob/client');
  const out: FileRef[] = [];
  for (const f of files) {
    toast(`Uploading ${f.name}…`);
    const safe = f.name.replace(/[^A-Za-z0-9._-]+/g, '-').slice(-80);
    const b = await upload(`${area}/${area === 'kit' ? 'items' : me.contributor}/${safe}`, f, { access: 'private', handleUploadUrl: '/api/admin/upload', multipart: f.size > 20 * 1024 * 1024 });
    out.push({ path: b.pathname, name: f.name, type: f.type || 'application/octet-stream', size: f.size });
  }
  return out;
}
const fileUrl = (f: FileRef & { url?: string }, dl = false) => f.url ?? `/api/admin/file?p=${encodeURIComponent(f.path)}${dl ? '&dl=1' : ''}`;
const fileList = (fs: FileRef[] = []) => fs.map((f) => f.type.startsWith('image/')
  ? `<a href="${fileUrl(f)}" target="_blank" rel="noopener"><img class="thumb" src="${fileUrl(f)}" alt="${esc(f.name)}" loading="lazy"></a>`
  : `<a class="b sm" href="${fileUrl(f, true)}">${esc(f.name)}</a>`).join(' ');
const FILE_INPUT = (name = 'files', required = false) => `<label>Screenshots or files<input type="file" name="${name}" multiple accept="image/*,video/*,application/pdf" ${required ? 'required' : ''}></label>`;

/* ---------------- promote (marketeers) ---------------- */
const K = { items: [] as Any[], canEdit: false };
async function loadPromote() {
  const [k, pr] = await Promise.all([api('marketing', { op: 'kit.list' }), api('marketing', { op: 'proof.list' })]);
  K.items = k.items; K.canEdit = k.canEdit; $('[data-add-kit]').hidden = !k.canEdit;
  $('[data-kit]').innerHTML = K.items.map((it) => `<article class="panel kit-item"><header><h2>${esc(it.title)}</h2><span class="chip">${esc(it.kind)}</span></header>
      ${it.text ? `<p class="full">${esc(it.text)}</p><button class="b sm" data-copy-kit="${esc(it.id)}">Copy text</button>` : ''}
      <div>${fileList(it.files)}</div>${K.canEdit ? `<button class="b sm danger" data-rm-kit="${esc(it.id)}">Remove</button>` : ''}</article>`).join('')
    || '<p class="muted panel">The promo kit is empty for now.</p>';
  $('[data-proofs-title]').textContent = pr.all ? 'Promotions reported by marketeers' : 'My promotions';
  $('[data-proofs]').innerHTML = `<thead><tr><th>When</th>${pr.all ? '<th>Who</th>' : ''}<th>Where</th><th>What</th><th>Proof</th></tr></thead><tbody>${
    pr.items.map((p: Any) => `<tr><td class="nowrap">${day(p.at)}</td>${pr.all ? `<td>${esc(p.name)}</td>` : ''}<td>${esc(p.where)}${p.url ? `<br><a href="${esc(p.url)}" target="_blank" rel="noopener nofollow">link</a>` : ''}</td><td class="ex">${esc(p.text)}</td><td>${fileList(p.files)}</td></tr>`).join('')
    || `<tr><td colspan="5" class="empty">Nothing reported yet.</td></tr>`}</tbody>`;
}
function wirePromote() {
  $('[data-kit]').addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    const c = t.closest<HTMLElement>('[data-copy-kit]'); if (c) { const it = K.items.find((x) => x.id === c.dataset.copyKit); if (it) await copy(it.text); return; }
    const r = t.closest<HTMLElement>('[data-rm-kit]'); if (r && confirm('Remove this from the kit?')) { try { await api('marketing', { op: 'kit.remove', id: r.dataset.rmKit }); await loadPromote(); } catch (err) { fail(err); } }
  });
  $('[data-report-promo]').addEventListener('click', () => {
    const body = openDrawer(`<h2>Report a promotion</h2><p class="muted">Where did you share Sanatan Facts? A screenshot is needed as proof.</p>
      <form data-proof-form><label>Where<input name="where" required maxlength="80" placeholder="WhatsApp group of our satsang, Instagram reel, YouTube comment…"></label>
      <label>Link (if public)<input name="url" type="url" placeholder="https://"></label>
      <label>What you shared<select name="kit"><option value="">Something of my own</option>${K.items.map((it) => `<option value="${esc(it.id)}">${esc(it.title)}</option>`).join('')}</select></label>
      <label>Notes<textarea name="text" maxlength="2000"></textarea></label>${FILE_INPUT('files', true)}<div><button class="b primary">Send report</button></div></form>`);
    $('[data-proof-form]', body).addEventListener('submit', async (ev) => {
      ev.preventDefault(); const form = ev.target as HTMLFormElement; const fd = new FormData(form);
      try {
        const files = await uploadFiles(form.querySelector('input[type=file]'), 'proofs');
        await api('marketing', { op: 'proof.add', where: String(fd.get('where')), url: String(fd.get('url') ?? ''), text: String(fd.get('text') ?? ''), ...(fd.get('kit') ? { kit: String(fd.get('kit')) } : {}), files });
        toast('Thank you! Reported.'); closeDrawer(); await loadPromote();
      } catch (err) { fail(err); }
    });
  });
  $('[data-add-kit]').addEventListener('click', () => {
    const body = openDrawer(`<h2>Add to the promo kit</h2><form data-kit-form><label>Title<input name="title" required minlength="3" maxlength="120"></label>
      <label>Kind<select name="kind"><option value="reel">Reel / video</option><option value="image">Image</option><option value="message">Ready message</option><option value="other">Other</option></select></label>
      <label>Text (a ready-to-paste message or caption)<textarea name="text" rows="6" maxlength="4000"></textarea></label>${FILE_INPUT()}<div><button class="b primary">Add</button></div></form>`);
    $('[data-kit-form]', body).addEventListener('submit', async (ev) => {
      ev.preventDefault(); const form = ev.target as HTMLFormElement; const fd = new FormData(form);
      try { const files = await uploadFiles(form.querySelector('input[type=file]'), 'kit'); await api('marketing', { op: 'kit.save', title: String(fd.get('title')), kind: String(fd.get('kind')), text: String(fd.get('text') ?? ''), files }); toast('Added'); closeDrawer(); await loadPromote(); } catch (err) { fail(err); }
    });
  });
}

/* ---------------- ideas ---------------- */
async function loadIdeas() {
  const r = await api('marketing', { op: 'idea.list' });
  $('[data-ideas-title]').textContent = r.all ? 'Ideas queue' : 'My ideas';
  $('[data-ideas-hint]').textContent = r.all ? 'Ideas from marketeers. Set a status and a note; the marketeer sees both.' : 'Ideas go to the administrators. Add screenshots if they help.';
  $('[data-ideas]').innerHTML = `<thead><tr><th>When</th>${r.all ? '<th>Who</th>' : ''}<th>Idea</th><th>Files</th><th>Status</th></tr></thead><tbody>${
    r.items.map((i: Any) => `<tr><td class="nowrap">${day(i.at)}</td>${r.all ? `<td>${esc(i.name)}</td>` : ''}<td class="ex">${esc(i.text)}${i.note ? `<small>Note: ${esc(i.note)}</small>` : ''}</td><td>${fileList(i.files)}</td>
      <td>${r.all ? `<select data-idea-status="${esc(i.id)}">${['new', 'planned', 'done', 'declined'].map((s) => `<option ${i.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>` : st(i.status)}</td></tr>`).join('')
    || `<tr><td colspan="5" class="empty">No ideas yet.</td></tr>`}</tbody>`;
}
function wireIdeas() {
  $('[data-new-idea]').addEventListener('click', () => {
    const body = openDrawer(`<h2>Share an idea</h2><form data-idea-form><label>Your idea<textarea name="text" rows="6" required minlength="10" maxlength="4000" placeholder="e.g. A 30-second reel on what the Gita really says about karma, for Instagram"></textarea></label>${FILE_INPUT()}<div><button class="b primary">Send</button></div></form>`);
    $('[data-idea-form]', body).addEventListener('submit', async (ev) => {
      ev.preventDefault(); const form = ev.target as HTMLFormElement;
      try { const files = await uploadFiles(form.querySelector('input[type=file]'), 'ideas'); await api('marketing', { op: 'idea.add', text: String(new FormData(form).get('text')), files }); toast('Thank you! Sent to the team.'); closeDrawer(); await loadIdeas(); } catch (err) { fail(err); }
    });
  });
  $('[data-ideas]').addEventListener('change', async (e) => {
    const sel = (e.target as HTMLElement).closest<HTMLSelectElement>('[data-idea-status]'); if (!sel) return;
    const note = prompt('Note to the marketeer (optional):') ?? '';
    try { await api('marketing', { op: 'idea.status', id: sel.dataset.ideaStatus, status: sel.value, note }); toast('Updated'); await loadIdeas(); } catch (err) { fail(err); }
  });
}

/* ---------------- data requests ---------------- */
async function loadRequests() {
  const r = await api('requests', { op: 'list' });
  $('[data-requests]').innerHTML = `<thead><tr><th>Asked</th><th>Who</th><th>Reason</th><th class="num">Submissions</th><th>Status</th><th></th></tr></thead><tbody>${
    r.items.map((q: Any) => `<tr><td class="nowrap">${day(q.at)}</td><td>${esc(q.name)}<br><small class="muted">${esc(q.contributor)}</small></td><td class="ex">${esc(q.reason ?? '')}${q.note ? `<small>Note: ${esc(q.note)}</small>` : ''}</td><td class="num">${q.submitted}</td><td>${st(q.status)}</td>
      <td class="nowrap">${q.status === 'open' ? `<button class="b sm danger" data-req="purge" data-c="${esc(q.contributor)}">Purge</button> <button class="b sm" data-req="decline" data-c="${esc(q.contributor)}">Decline</button>` : ''}</td></tr>`).join('')
    || '<tr><td colspan="6" class="empty">No requests.</td></tr>'}</tbody>`;
}
function wireRequests() {
  $('[data-requests]').addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-req]'); if (!b) return;
    const op = b.dataset.req!; const note = prompt(op === 'purge' ? 'Purge everything about this person? It cannot be undone. Reason (logged):' : 'Why keep the data? (emailed to them)'); if (!note || note.trim().length < 3) return;
    if (op === 'purge' && prompt('Type PURGE to confirm') !== 'PURGE') return;
    try { await api('requests', { op, contributor: b.dataset.c, note }); toast(op === 'purge' ? 'Purged' : 'Declined'); await loadRequests(); } catch (err) { fail(err); }
  });
}

/* ---------------- reports from the public (flags) ---------------- */
const FL = { scope: 'open', items: [] as Any[] };
const REASON: Record<string, string> = { spam: 'Spam', abuse: 'Abusive', disrespectful: 'Disrespectful', 'personal-info': 'Private details', 'wrong-picture': 'Wrong picture', other: 'Other' };
async function loadFlags() {
  const r = await api('flags', { op: 'list', scope: FL.scope }); FL.items = r.items;
  $('[data-badge=flags]').textContent = FL.scope === 'open' && FL.items.length ? String(FL.items.length) : '';
  $('[data-flags]').innerHTML = FL.items.length ? FL.items.map((x) => `<article class="panel"><p><b>${esc(REASON[x.reason] ?? x.reason)}</b> · reported by ${esc(x.byName)} · ${when(x.at)}${x.status !== 'open' ? ` · ${st(x.status === 'hidden' ? 'rejected' : 'accepted')} ${esc(x.status)}: ${esc(x.note ?? '')}` : ''}</p>
      ${x.text ? `<p class="muted">${esc(x.text)}</p>` : ''}
      ${x.post ? `<div class="full"><b>${esc(x.post.name)}</b> (${esc(x.post.kind)}, ${esc(x.post.status)}${x.post.hidden ? ', hidden' : ''}): ${esc(x.post.text.slice(0, 600))}</div>${fileList(x.post.files)}` : '<p class="muted">The post was removed.</p>'}
      ${x.status === 'open' ? `<div class="btns"><button class="b" data-flag="${esc(x.id)}" data-act="dismiss">Keep the post</button><button class="b danger" data-flag="${esc(x.id)}" data-act="hide">Hide the post</button>${x.post && me.canBlock ? `<button class="b danger" data-flag-block="${esc(x.post.contributor)}" data-name="${esc(x.post.name)}">Block the author</button>` : ''}</div>` : ''}</article>`).join('')
    : '<p class="empty">No reports. 🙏</p>';
}
function wireFlags() {
  $$('[data-flag-scope]').forEach((b) => b.addEventListener('click', () => { FL.scope = b.dataset.flagScope!; $$('[data-flag-scope]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); loadFlags().catch(fail); }));
  $('[data-flags]').addEventListener('click', async (e) => {
    const t = (e.target as HTMLElement);
    const bl = t.closest<HTMLElement>('[data-flag-block]'); if (bl) { personAction('block', bl.dataset.flagBlock!, bl.dataset.name ?? '').then(() => loadFlags()).catch(fail); return; }
    const b = t.closest<HTMLElement>('[data-flag]'); if (!b) return;
    const note = prompt(b.dataset.act === 'hide' ? 'Why hide it? (logged, shown to the author)' : 'Why keep it? (logged)'); if (!note || note.trim().length < 3) return;
    try { await api('flags', { op: 'resolve', ids: [b.dataset.flag], action: b.dataset.act, note }); toast('Done'); await loadFlags(); } catch (err) { fail(err); }
  });
}

export function start() {
  wireSubs(); wireNoms(); wirePeople(); wireDrives(); wirePromote(); wireIdeas(); wireRequests(); wireReports(); wireAudit(); wireFlags();
  currentUser().then((c) => (c ? boot() : showGate()));
}
