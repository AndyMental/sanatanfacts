// Client for /admin. Every call goes to /api/admin/* with the session cookie; the server checks roles.
import { currentUser, requireSignIn, signOut } from '../../lib/client-auth';
import { groupedBars, stackedBars, hbars } from './charts';

type Any = Record<string, any>;
type Me = { contributor: string; name: string; avatar: string; isAdmin: boolean; isPlatformAdmin: boolean; canGrantCoordinator: boolean; isCoordinator: boolean; isReviewer: boolean; canManage: boolean; roles: string[] };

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
  overview: loadOverview, submissions: loadSubs, nominations: loadNoms, people: loadPeople, drives: loadDrives, reports: loadReports, audit: loadAudit,
};
const allowedView = (v: string) => me.canManage || v === 'submissions' || v === 'drives';
function route() {
  let v = location.hash.slice(1) || (me.canManage ? 'overview' : 'drives');
  if (!VIEWS[v] || !allowedView(v)) v = me.canManage ? 'overview' : 'drives';
  $$('[data-view]').forEach((s) => (s.hidden = s.dataset.view !== v));
  $$('[data-view-link]').forEach((a) => { if (a.dataset.viewLink !== v) a.removeAttribute('aria-current'); else a.setAttribute('aria-current', 'page'); });
  VIEWS[v]().catch(fail);
}

async function boot() {
  try { me = await api<Me>('me'); } catch (e) {
    $('[data-gate]').hidden = false;
    $('[data-gate-msg]').innerHTML = `${esc((e as Error).message)} <button class="b sm" data-signout>Sign out</button>`;
    $('[data-signin]').innerHTML = ''; $('[data-signout]')?.addEventListener('click', signOut); return;
  }
  $('[data-gate]').hidden = true;
  const nav = $('[data-nav]'); nav.hidden = false;
  $$('[data-view-link]', nav).forEach((a) => (a.hidden = !allowedView(a.dataset.viewLink!)));
  if (!me.canManage) { $('[data-view-link="drives"] span:not(.ic)').textContent = 'My drives'; $('[data-view-link="submissions"] span:not(.ic)').textContent = 'My queue'; }
  $$('[data-manage-only]').forEach((x) => (x.hidden = !me.canManage));
  const role = me.isAdmin ? 'Super admin' : me.isPlatformAdmin ? 'Platform admin' : me.isCoordinator ? 'Coordinator' : 'Reviewer';
  $$('[data-super-only]').forEach((x) => (x.hidden = !me.isAdmin));
  const m = $('[data-me]'); m.hidden = false;
  m.innerHTML = `<div class="who">${me.avatar ? `<img src="${esc(me.avatar)}" alt="" referrerpolicy="no-referrer">` : ''}<span><b>${esc(me.name)}</b><br><span class="role muted">${role}</span></span></div><button class="b sm" data-signout>Sign out</button>`;
  $('[data-signout]', m).addEventListener('click', signOut);
  window.addEventListener('hashchange', route);
  route();
  if (me.canManage) api('overview').then(setBadges).catch(() => {});
}
function setBadges(o: Any) {
  $('[data-badge=submissions]').textContent = o.pending ? String(o.pending) : '';
  $('[data-badge=nominations]').textContent = o.nominationsOpen ? String(o.nominationsOpen) : '';
}

/* ---------------- overview ---------------- */
async function loadOverview() {
  const o = await api('overview'); setBadges(o);
  const card = (n: number, label: string, href: string) => `<a class="kpi" href="${href}"><b>${n}</b><span>${label}</span></a>`;
  $('[data-ov-cards]').innerHTML = [
    card(o.pending, 'Pending submissions', '#submissions'), card(o.nominationsOpen, 'Open nominations', '#nominations'),
    card(o.upcomingDrives, 'Upcoming drives', '#drives'), card(o.decisionsThisMonth, 'Decisions this month', '#reports'),
    ...Object.entries(o.roles as Record<string, number>).map(([r, n]) => card(n, `${r[0].toUpperCase()}${r.slice(1)}s`, '#people')),
  ].join('');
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
const S = { items: [] as Any[], drives: [] as Any[], scope: 'pending', sel: new Set<string>(), sort: 'submitted', dir: 1, deciders: {} as Any };
async function loadSubs() {
  $('[data-sub-title]').textContent = me.canManage ? 'Submissions queue' : 'My queue';
  const r = await api('submissions', { op: 'list', scope: me.canManage ? S.scope : 'pending' });
  S.items = r.items; S.drives = r.drives; S.deciders = r.deciders; S.sel.clear();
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
  $<HTMLSelectElement>('[data-bulk-drive]').innerHTML = S.drives.filter((d) => d.status === 'planned').map((d) => `<option value="${esc(d.id)}">${esc(d.title)} · ${day(d.start)}</option>`).join('') || '<option value="">No planned drives</option>';
  renderSubs();
  if (me.canManage) api('overview').then(setBadges).catch(() => {});
}
function filteredSubs() {
  const f = Object.fromEntries(new FormData($<HTMLFormElement>('[data-sub-filters]'))) as Record<string, string>;
  const q = (f.q ?? '').toLowerCase().trim();
  return S.items.filter((s) => {
    if (f.kind && s.kind !== f.kind) return false;
    if (f.basis && (s.fields?.basis ?? 'unstated') !== f.basis) return false;
    if (f.entry && !s.target.includes(f.entry.trim())) return false;
    if (f.channel && s.channel !== f.channel) return false;
    if (f.status && s.status !== f.status) return false;
    if (f.drive === '-' && s.drive) return false;
    if (f.drive && f.drive !== '-' && s.drive !== f.drive) return false;
    const a = ageDays(s.submitted);
    if (f.age === '7' && a >= 7) return false; if (f.age === '30' && (a < 7 || a > 30)) return false; if (f.age === '31' && a <= 30) return false;
    if (q && !`${s.id} ${s.text} ${s.name} ${s.contributor} ${s.target} ${s.fields?.reference ?? ''}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort((x, y) => String(x[S.sort] ?? '').localeCompare(String(y[S.sort] ?? '')) * S.dir);
}
function renderSubs() {
  const rows = filteredSubs();
  const driveName = (id: string) => S.drives.find((d) => d.id === id)?.title ?? id;
  const th = (k: string, l: string) => `<th data-sort="${k}">${l}${S.sort === k ? (S.dir > 0 ? ' ↑' : ' ↓') : ''}</th>`;
  const allSel = rows.length > 0 && rows.every((s) => S.sel.has(s.id));
  $('[data-sub-table]').innerHTML = `<thead><tr><th><input type="checkbox" data-sel-all ${allSel ? 'checked' : ''} aria-label="Select all shown"></th>${th('submitted', 'Age')}${th('kind', 'Kind')}<th>Basis</th>${th('target', 'Entry')}${th('channel', 'Via')}${th('name', 'From')}<th>Text</th>${th('status', 'Status')}${th('drive', 'Drive')}<th></th></tr></thead><tbody>${
    rows.map((s) => `<tr class="${S.sel.has(s.id) ? 'sel' : ''}"><td><input type="checkbox" data-sel="${esc(s.id)}" ${S.sel.has(s.id) ? 'checked' : ''} aria-label="Select ${esc(s.id)}"></td>
      <td class="nowrap" title="${esc(s.submitted)}">${ageLabel(s.submitted)}</td><td>${esc(s.kind)}</td><td>${esc(BASIS[s.fields?.basis] ?? s.fields?.basis ?? '—')}</td>
      <td>${entryUrl(s.target) ? `<a href="${entryUrl(s.target)}" target="_blank" rel="noopener">${esc(s.target)}</a>` : esc(s.target)}</td><td>${esc(s.channel)}</td><td>${esc(s.name)}</td>
      <td class="ex">${esc(s.text.slice(0, 160))}${s.text.length > 160 ? '…' : ''}${s.note ? `<small>Note: ${esc(s.note)}</small>` : ''}</td>
      <td>${st(s.status)}</td><td>${s.drive ? esc(driveName(s.drive)) : '<span class="muted">—</span>'}</td><td><button class="b sm" data-open="${esc(s.id)}">${s.status === 'pending' ? 'Decide' : 'Open'}</button></td></tr>`).join('')
    || `<tr><td colspan="11" class="empty">${me.canManage ? 'Nothing matches these filters.' : 'Nothing assigned to you yet. Items appear here when a coordinator adds you to a drive.'}</td></tr>`}</tbody>`;
  $('[data-sub-count]').textContent = `${rows.length} shown of ${S.items.length}`;
  const bulk = $('[data-bulk]'); bulk.hidden = S.sel.size === 0; $('[data-bulk-n]').textContent = `${S.sel.size} selected`;
}
function subDrawer(s: Any) {
  const f = s.fields ?? {};
  const body = openDrawer(`<h2>${esc(s.kind)} on ${esc(s.target)}</h2>
    <div class="meta">${st(s.status)} <span>${esc(s.id)}</span> · <span>${esc(s.name)}</span> · <span>${esc(s.channel)}</span> · <span>${when(s.submitted)}</span>${entryUrl(s.target) ? ` · <a href="${entryUrl(s.target)}" target="_blank" rel="noopener">Open entry</a>` : ''}</div>
    <div class="full">${esc(s.text)}</div>
    ${Object.keys(f).length ? `<dl class="muted small">${Object.entries(f).map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(k === 'basis' ? BASIS[v as string] ?? v : v)}</div>`).join('')}</dl>` : ''}
    ${(s.links ?? []).length ? `<p>${s.links.map((l: string, i: number) => `<a href="${esc(l)}" target="_blank" rel="noopener nofollow">Link ${i + 1}</a>`).join(' · ')}</p>` : ''}
    ${s.decidedAt ? `<p class="muted small">Decided ${when(s.decidedAt)}${s.decidedBy ? ` by ${esc(S.deciders[s.decidedBy]?.name ?? s.decidedBy)}` : ''}</p>` : ''}
    <form data-decide>
      <div class="radio">${[['accepted', 'Accept'], ['partial', 'Partly accept'], ['rejected', 'Not accepted']].map(([v, l]) => `<label><input type="radio" name="status" value="${v}" ${s.status === v ? 'checked' : ''} required> ${l}</label>`).join('')}</div>
      <label>Public note (shown with the submission in the entry's Discussion)<textarea name="note" required minlength="3" maxlength="1000" placeholder="e.g. Checked against Bhagavad Gita 2.47; the wording is corrected.">${esc(s.note ?? '')}</textarea></label>
      ${S.drives.length ? `<label>Decided in drive (optional)<select name="drive"><option value="">—</option>${S.drives.map((d) => `<option value="${esc(d.id)}" ${s.drive === d.id ? 'selected' : ''}>${esc(d.title)} · ${day(d.start)}</option>`).join('')}</select></label>` : ''}
      <div><button class="b primary">Save decision</button></div>
    </form>`);
  $('[data-decide]', body).addEventListener('submit', async (e) => {
    e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target as HTMLFormElement)) as Record<string, string>;
    try { await api('submissions', { op: 'decide', ids: [s.id], status: fd.status, note: fd.note, ...(fd.drive ? { drive: fd.drive } : {}) }); toast('Decision saved'); closeDrawer(); await afterDecide(); } catch (err) { fail(err); }
  });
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
    const drive = $<HTMLSelectElement>('[data-bulk-drive]').value; if (!drive) return toast('Plan a drive first', true);
    try { const r = await api('submissions', { op: 'assign', ids: [...S.sel], drive }); toast(`${r.assigned.length} added to the drive agenda`); await loadSubs(); } catch (e) { fail(e); }
  });
  $('[data-bulk-decide]').addEventListener('click', async () => {
    const status = $<HTMLSelectElement>('[data-bulk-status]').value; const note = $<HTMLInputElement>('[data-bulk-note]').value.trim();
    if (note.length < 3) return toast('Write a public note for the decision', true);
    if (!confirm(`Mark ${S.sel.size} submission(s) as "${status}" with this note?\n\n${note}`)) return;
    const drive = $<HTMLSelectElement>('[data-bulk-drive]').value;
    try { const r = await api('submissions', { op: 'decide', ids: [...S.sel], status, note, ...(me.canManage && drive ? { drive } : {}) }); toast(`${r.decided.length} decided`); $<HTMLInputElement>('[data-bulk-note]').value = ''; await loadSubs(); } catch (e) { fail(e); }
  });
}

/* ---------------- nominations ---------------- */
const N = { scope: 'open', items: [] as Any[], isAdmin: false, canCoord: false };
async function loadNoms() {
  const r = await api('nominations', { op: 'list', status: N.scope }); N.items = r.items; N.isAdmin = r.isAdmin; N.canCoord = !!r.canGrantCoordinator;
  $('[data-nom-hint]').textContent = N.isAdmin ? 'Private email and phone are shown to the super admin only. Never paste them into public notes.'
    : N.canCoord ? 'As a platform admin you can grant any volunteer role, including coordinator.' : 'Coordinators can grant reviewer, moderator and marketeer. Platform admins grant coordinator.';
  const ROLES = ['reviewer', 'moderator', 'coordinator', 'marketeer'];
  $('[data-nom-list]').innerHTML = N.items.map((n) => `<article class="nom" data-nom="${esc(n.id)}">
    <div><header>${n.avatar ? `<img src="${esc(n.avatar)}" alt="" referrerpolicy="no-referrer">` : ''}<div><b>${esc(n.name)}</b> ${st(n.status)}<br><small class="muted">${esc(n.contributor)} · nominated ${day(n.submitted)}</small></div></header>
      <div>${n.roles.map((r: string) => `<span class="chip">${esc(r)}</span>`).join('')}</div>
      <p class="stmt">${esc(n.statement)}</p>
      <dl><dt>Languages</dt><dd>${esc((n.languages ?? []).join(', ') || '—')}</dd><dt>Availability</dt><dd>${esc(n.availability || '—')}</dd>
      <dt>Links</dt><dd>${(n.links ?? []).map((l: string) => `<a href="${esc(l)}" target="_blank" rel="noopener nofollow">${esc(l)}</a>`).join('<br>') || '—'}</dd>
      ${n.granted?.length ? `<dt>Granted</dt><dd>${esc(n.granted.join(', '))}</dd>` : ''}${n.note ? `<dt>Note sent</dt><dd>${esc(n.note)}</dd>` : ''}</dl>
      ${N.isAdmin ? `<div class="priv"><b>Private (super admin only)</b><br>Email: ${n.email ? `<a href="mailto:${esc(n.email)}">${esc(n.email)}</a>` : '—'} · Phone: ${esc(n.phone ?? '—')}</div>` : ''}</div>
    <form class="act"><b>Decide</b>
      <div class="roles">${ROLES.map((r) => `<label><input type="checkbox" name="granted" value="${r}" ${n.roles.includes(r) && (N.canCoord || r !== 'coordinator') ? 'checked' : ''} ${!N.canCoord && r === 'coordinator' ? 'disabled' : ''}> ${r}</label>`).join('')}</div>
      <label>Note to the nominee<textarea name="note" maxlength="1000" placeholder="Welcome! Your first bootcamp is…  /  Could you add a link to…">${''}</textarea></label>
      <div class="btns"><button class="b primary" value="approve">Approve</button><button class="b" value="needs-info">Needs info</button><button class="b danger" value="reject">Reject</button></div>
    </form></article>`).join('') || '<p class="muted panel">No nominations here.</p>';
}
function wireNoms() {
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
const roleLabel = (r: string) => (r === 'platform-admin' ? 'Platform admin' : r[0].toUpperCase() + r.slice(1));
const P = { people: [] as Any[], isAdmin: false, role: '' };
async function peopleList() { const r = await api('people', { op: 'list' }); P.people = r.people; P.isAdmin = r.isAdmin; return P.people; }
async function loadPeople() { await peopleList(); renderPeople(); }
function renderPeople() {
  const counts = ['platform-admin', 'coordinator', 'reviewer', 'moderator', 'marketeer'].map((r) => [r, P.people.filter((p) => p.roles.includes(r)).length] as const);
  $('[data-people-roles]').innerHTML = `<button class="b" data-prole="" aria-pressed="${!P.role}">Everyone (${P.people.length})</button>` + counts.map(([r, n]) => `<button class="b" data-prole="${r}" aria-pressed="${P.role === r}">${roleLabel(r)}s (${n})</button>`).join('');
  const q = $<HTMLInputElement>('[data-people-q]').value.toLowerCase().trim();
  const rows = P.people.filter((p) => (!P.role || p.roles.includes(P.role)) && (!q || `${p.name} ${p.contributor} ${(p.languages ?? []).join(' ')}`.toLowerCase().includes(q)));
  $('[data-people-table]').innerHTML = `<thead><tr><th>Name</th><th>Roles</th><th>Languages</th><th>Joined</th><th class="num">Submissions</th><th class="num">Accepted</th></tr></thead><tbody>${
    rows.map((p) => `<tr><td><b>${esc(p.name)}</b><br><small class="muted">${esc(p.contributor)}</small></td>
      <td>${p.roles.map((r: string) => `<span class="chip">${esc(roleLabel(r))}${P.isAdmin ? ` <button class="b sm danger" style="min-height:0;padding:0 .3em" data-revoke="${esc(p.contributor)}" data-role="${esc(r)}" aria-label="Revoke ${esc(r)} from ${esc(p.name)}" title="Revoke">✕</button>` : ''}</span>`).join('')}</td>
      <td>${esc((p.languages ?? []).join(', '))}</td><td class="nowrap">${day(p.joined)}</td><td class="num">${p.submitted}</td><td class="num">${p.accepted}</td></tr>`).join('')
    || '<tr><td colspan="6" class="empty">No one yet.</td></tr>'}</tbody>`;
}
function wirePeople() {
  $('[data-add-padmin]').addEventListener('click', () => {
    const body = openDrawer(`<h2>Add a platform admin</h2><p class="muted">Platform admins can do everything a coordinator can and can also grant the coordinator role. They cannot see private email or phone numbers, and only you can add or remove them. The person must have signed in to Sanatan Facts once.</p>
      <form data-padmin-form><label>Their Google sign-in email<input name="email" type="email" required autocomplete="off" /></label><label>Reason (logged, without the email)<textarea name="note" required minlength="3" maxlength="500"></textarea></label><div><button class="b primary">Make platform admin</button></div></form>`);
    $('[data-padmin-form]', body).addEventListener('submit', async (ev) => {
      ev.preventDefault(); const fd = new FormData(ev.target as HTMLFormElement);
      try { const r = await api('people', { op: 'grant-platform-admin', email: String(fd.get('email')), note: String(fd.get('note')) }); toast(`${r.name} is now a platform admin`); closeDrawer(); await loadPeople(); } catch (err) { fail(err); }
    });
  });
  $('[data-people-q]').addEventListener('input', renderPeople);
  $('[data-people-roles]').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-prole]'); if (b) { P.role = b.dataset.prole!; renderPeople(); } });
  $('[data-people-table]').addEventListener('click', (e) => {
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
  $('[data-drive-title]').textContent = me.canManage ? 'Bootcamps & drives' : 'My drives';
  const r = await api('drives', { op: 'list' }); D.drives = r.drives; D.names = r.names;
  const nm = (c: string) => esc(D.names[c]?.name ?? c);
  $('[data-drive-table]').innerHTML = `<thead><tr><th>Start</th><th>Title</th><th>Kind</th><th>Coordinator</th><th class="num">Reviewers</th><th class="num">On agenda</th><th>Status</th><th></th></tr></thead><tbody>${
    D.drives.map((d) => `<tr><td class="nowrap">${when(d.start)}<br><small class="muted">${d.durationMin} min</small></td><td><b>${esc(d.title)}</b>${d.zoomUrl ? `<br><a href="${esc(d.zoomUrl)}" target="_blank" rel="noopener">Zoom link</a>` : ''}</td>
      <td>${esc(d.kind)}</td><td>${nm(d.coordinator)}</td><td class="num">${d.reviewers.length}</td><td class="num">${d.targets.length}</td><td>${st(d.status)}</td>
      <td class="nowrap"><button class="b sm" data-agenda-id="${esc(d.id)}">Agenda</button>${me.canManage ? ` <button class="b sm" data-edit="${esc(d.id)}">Edit</button>${d.status === 'planned' ? ` <button class="b sm" data-done="${esc(d.id)}">Mark done</button>` : ''}` : ''}</td></tr>`).join('')
    || `<tr><td colspan="8" class="empty">${me.canManage ? 'No drives yet. Plan a bootcamp or discussion drive.' : 'You have not been invited to a drive yet.'}</td></tr>`}</tbody>`;
  const want = pendingAgenda || (!me.canManage && D.drives.find((d) => d.status === 'planned')?.id) || '';
  pendingAgenda = '';
  if (want) await showAgenda(want); else $('[data-agenda]').hidden = true;
}
async function driveForm(d?: Any) {
  const people = me.canManage ? await peopleList().catch(() => [] as Any[]) : [];
  const coords = people.filter((p) => p.roles.includes('coordinator'));
  if (!coords.some((p) => p.contributor === me.contributor)) coords.unshift({ contributor: me.contributor, name: `${me.name} (you)` });
  const reviewers = people.filter((p) => p.roles.includes('reviewer'));
  const start = d ? localInput(d.start) : localInput(new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 11) + '13:30:00.000Z');
  const body = openDrawer(`<h2>${d ? 'Edit drive' : 'New drive'}</h2>
    <form data-drive-form>
      <div class="row"><label>Kind<select name="kind"><option value="bootcamp" ${d?.kind === 'bootcamp' ? 'selected' : ''}>Bootcamp</option><option value="discussion-drive" ${d?.kind === 'discussion-drive' ? 'selected' : ''}>Discussion drive</option></select></label>
      <label>Status<select name="status">${['planned', 'done', 'cancelled'].map((s) => `<option ${d?.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label></div>
      <label>Title<input name="title" required minlength="3" maxlength="120" value="${esc(d?.title ?? '')}" placeholder="Bhagavad Gita corrections, December drive"></label>
      <div class="row"><label>Start (your time zone)<input type="datetime-local" name="start" required value="${start}"></label>
      <label>Duration (minutes)<input type="number" name="durationMin" min="15" max="600" step="15" value="${d?.durationMin ?? 90}"></label></div>
      <label>Zoom link<input type="url" name="zoomUrl" value="${esc(d?.zoomUrl ?? '')}" placeholder="https://zoom.us/j/…"></label>
      <label>Coordinator<select name="coordinator">${coords.map((p) => `<option value="${esc(p.contributor)}" ${(d?.coordinator ?? me.contributor) === p.contributor ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <fieldset style="border:0;padding:0;margin:0"><legend class="small muted"><b>Invited reviewers</b></legend><div class="pick">${reviewers.map((p) => `<label><input type="checkbox" name="reviewers" value="${esc(p.contributor)}" ${d?.reviewers?.includes(p.contributor) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('') || '<span class="muted">No reviewers yet. Approve nominations first.</span>'}</div></fieldset>
      <label>Agenda: submission ids or entry slugs, one per line<textarea name="targets" rows="5" placeholder="a1b2c3d4&#10;dictionary/dharma&#10;facts/aryan-invasion">${esc((d?.targets ?? []).join('\n'))}</textarea></label>
      <label>Notes<textarea name="notes" maxlength="2000">${esc(d?.notes ?? '')}</textarea></label>
      <div><button class="b primary">${d ? 'Save changes' : 'Create drive'}</button></div>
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
    <p class="muted">${when(d.start)} · ${d.durationMin} min · ${esc(d.kind)} · coordinator ${esc(nm(d.coordinator))} · ${d.reviewers.length} reviewers · ${open} open of ${items.length}${d.zoomUrl ? ` · <a href="${esc(d.zoomUrl)}" target="_blank" rel="noopener">Join Zoom</a>` : ''}</p>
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
export function start() {
  wireSubs(); wireNoms(); wirePeople(); wireDrives(); wireReports(); wireAudit();
  currentUser().then((c) => (c ? boot() : showGate()));
}
