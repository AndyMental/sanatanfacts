// Records the end-to-end walkthrough of Sanatan Facts as one video, scene by scene, with demo people.
// Step 1 of 3: the video comes first, at a natural pace. Each `say(id)` marks a narration beat and pauses briefly;
// the narration (script.json) is then written to fit what the video shows (frames.mjs helps), rendered in Andy's
// voice (voice.py) and laid over it (mix.py).
// Page loads and mail waits are cut out when stitching, so the video never sits on a blank or idle screen.
// Everything typed on camera is typed the way people type: small letters, short, the odd spelling mistake.
// Outputs (walkthrough/out): NN-scene.webm + NN-scene.json, walkthrough.mp4, lines.json (when each beat starts)
// Usage: SF_ENV=… SF_DEMO_KEY=… node record.mjs [scene-name…]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { BASE, PEOPLE, email, stateFile, inbox, waitMail, codeOf, as, sleep } from './lib.mjs';

const OUT = path.join(import.meta.dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const SIZE = { width: 1280, height: 720 };
const SCRIPT = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'script.json'), 'utf8'));
/** A short pause per beat, so the viewer can follow the story; the narration is fitted afterwards. */
const beat = (id) => {
  const [sc, n] = [id.slice(0, id.lastIndexOf('-')), Number(id.slice(id.lastIndexOf('-') + 1))];
  const words = (SCRIPT[sc]?.[n - 1] ?? '').split(/\s+/).length;
  return Math.min(6, Math.max(2, words / 2.1 * 0.5));
};

// ---------- on-screen helpers (a visible cursor, click ripples, chapter cards, the demo inbox panel) ----------
const CURSOR = `(() => {
  const add = () => {
    if (document.getElementById('__c')) return;
    const c = document.createElement('div'); c.id = '__c';
    c.style.cssText = 'position:fixed;z-index:2147483647;left:-40px;top:-40px;width:22px;height:22px;margin:-3px 0 0 -3px;pointer-events:none;transition:transform .08s';
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(c);
    addEventListener('mousemove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }, true);
    addEventListener('mousedown', (e) => {
      const r = document.createElement('div');
      r.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;width:36px;height:36px;margin:-18px 0 0 -18px;border-radius:50%;border:3px solid #e8792b;left:' + e.clientX + 'px;top:' + e.clientY + 'px;animation:__rip .55s ease-out forwards';
      document.documentElement.appendChild(r); setTimeout(() => r.remove(), 600);
    }, true);
    const s = document.createElement('style'); s.textContent = '@keyframes __rip{from{transform:scale(.4);opacity:1}to{transform:scale(1.8);opacity:0}} ::-webkit-scrollbar{display:none}'; document.documentElement.appendChild(s);
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', add); else add();
  // Privacy for the recording: blur desk rows and cards that are not from a demo person (real people's posts).
  const DEMO = ${JSON.stringify(Object.values(PEOPLE).flatMap((p) => [p.name.toLowerCase(), p.name.split(' ')[0].toLowerCase() + ' ']))};
  const mask = () => document.querySelectorAll('[data-sub-table] tbody tr, [data-nom], .adm-main table.t tbody tr').forEach((el) => {
    const t = el.textContent.toLowerCase();
    const mine = DEMO.some((n) => t.includes(n)) || el.querySelector('.empty');
    el.style.filter = mine ? '' : 'blur(6px)';
  });
  new MutationObserver(mask).observe(document, { childList: true, subtree: true });
})();`;

async function card(page, title, sub, color = '#7a1f2b', ms = 3000) {
  await page.evaluate(([title, sub, color]) => {
    const d = document.createElement('div'); d.id = '__card';
    d.style.cssText = `position:fixed;inset:0;z-index:2147483640;display:grid;place-items:center;background:${color};color:#fff;font-family:system-ui,sans-serif;text-align:center;opacity:0;transition:opacity .4s`;
    d.innerHTML = `<div><div style="font-size:52px;font-weight:800;letter-spacing:-.5px">${title}</div><div style="font-size:24px;margin-top:14px;opacity:.9">${sub}</div></div>`;
    document.documentElement.appendChild(d); requestAnimationFrame(() => (d.style.opacity = '1'));
  }, [title, sub, color]);
  await sleep(ms);
  await page.evaluate(() => { const d = document.getElementById('__card'); if (d) { d.style.opacity = '0'; setTimeout(() => d.remove(), 450); } });
  await sleep(450);
}

/** Show a demo person's mail in a panel over the page; returns a function that takes it away. */
async function openMail(page, k, m) {
  await page.evaluate(([who, m]) => {
    const d = document.createElement('div'); d.id = '__mail';
    d.style.cssText = 'position:fixed;top:16px;right:16px;bottom:16px;width:500px;z-index:2147483600;background:#fff;color:#111;border-radius:14px;box-shadow:0 18px 60px rgba(0,0,0,.35);display:flex;flex-direction:column;overflow:hidden;font-family:system-ui,sans-serif;transform:translateX(540px);transition:transform .45s ease-out';
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    d.innerHTML = `<div style="background:#1f2937;color:#fff;padding:12px 16px;font-size:14px">📬 Inbox · <b>${esc(who)}</b></div>
      <div style="padding:14px 16px;border-bottom:1px solid #e5e7eb"><div style="font-weight:700;font-size:17px">${esc(m.subject)}</div><div style="color:#6b7280;font-size:13px;margin-top:4px">From ${esc(m.from)}</div></div>`;
    const f = document.createElement('iframe'); f.setAttribute('sandbox', ''); f.style.cssText = 'flex:1;border:0;width:100%';
    f.srcdoc = m.html || `<pre style="white-space:pre-wrap;font:15px/1.5 system-ui;padding:8px">${esc(m.text)}</pre>`;
    d.appendChild(f); document.documentElement.appendChild(d); requestAnimationFrame(() => (d.style.transform = 'translateX(0)'));
  }, [email(k), m]);
  await sleep(500);
  return async () => {
    await page.evaluate(() => { const d = document.getElementById('__mail'); if (d) { d.style.transform = 'translateX(540px)'; setTimeout(() => d.remove(), 500); } });
    await sleep(500);
  };
}

// ---------- scene machinery ----------
let browser;
async function scene(name, who, fn) {
  const ctx = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, colorScheme: 'light', recordVideo: { dir: OUT, size: SIZE }, ...(who ? { storageState: stateFile(who) } : {}), locale: 'en-IN', timezoneId: 'Asia/Kolkata' });
  await ctx.addInitScript(CURSOR);
  await ctx.addInitScript(() => { try { localStorage.removeItem('sf_size'); localStorage.removeItem('sf_theme'); } catch {} });
  await ctx.route(/google-analytics\.com|googletagmanager\.com|doubleclick\.net/, (r) => r.abort());
  const t0 = Date.now(); // the video starts with the page
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? (page.__answer ?? 'checked') : undefined));
  const now = () => (Date.now() - t0) / 1000;
  const meta = { scene: name, lines: [], cuts: [] }; // cuts: [from, to] seconds of dead time (loading, waiting)
  page.__cut = async (fn) => { const a = now(); try { return await fn(); } finally { meta.cuts.push([a, Math.max(a, now() - 0.25)]); } };
  /** Mark narration beat `id` now; resolves after a short pause (actions can run during it). */
  const say = (id) => { meta.lines.push({ id, t: now() }); return sleep(beat(id) * 1000); };
  try { await fn(page, say); }
  catch (e) { await page.screenshot({ path: path.join(OUT, `fail-${name}.png`) }).catch(() => {}); throw e; }
  finally {
    const video = page.video();
    await ctx.close();
    const base = `${String(ORDER.indexOf(name) + 1).padStart(2, '0')}-${name}`;
    if (video) fs.renameSync(await video.path(), path.join(OUT, `${base}.webm`));
    fs.writeFileSync(path.join(OUT, `${base}.json`), JSON.stringify(meta, null, 1));
  }
}

async function go(page, url) {
  await page.__cut(async () => {
    for (let i = 0; ; i++) { // the network here drops now and then: retry a page that does not load
      try { await page.goto(BASE + url, { waitUntil: 'load', timeout: 30000 }); break; } catch (e) { if (i >= 2) throw e; await sleep(3000); }
    }
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.mouse.move(1100, 600); await sleep(600);
  });
}
async function point(page, loc) {
  await loc.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'smooth' })).catch(() => loc.scrollIntoViewIfNeeded()); await sleep(700);
  const b = await loc.boundingBox(); if (!b) return;
  await page.mouse.move(b.x + Math.min(b.width / 2, 60), b.y + b.height / 2, { steps: 20 }); await sleep(250);
}
async function click(page, loc) { await point(page, loc); await loc.click(); await sleep(600); }
/** Type like a person: uneven speed, a pause now and then. */
async function type(page, loc, text) {
  await click(page, loc);
  for (const ch of text) {
    await loc.pressSequentially(ch);
    await sleep(55 + Math.random() * 110 + (ch === ' ' && Math.random() < 0.15 ? 350 : 0));
  }
  await sleep(400);
}
/** Smooth scroll to an element (top a little below the header) or by a number of pixels. */
async function glide(page, target, ms = 1600) {
  const y = typeof target === 'number' ? await page.evaluate((d) => scrollY + d, target)
    : await page.locator(target).first().evaluate((e) => e.getBoundingClientRect().top + scrollY - 110);
  await page.evaluate(([y, ms]) => new Promise((res) => {
    const y0 = scrollY, t0 = performance.now(), e = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => { const k = Math.min(1, (now - t0) / ms); scrollTo(0, y0 + (y - y0) * e(k)); k < 1 ? requestAnimationFrame(step) : res(); };
    requestAnimationFrame(step);
  }), [y, ms]);
  await sleep(300);
}
/** Scroll slowly through the page while a line plays. */
async function drift(page, px, ms) { await glide(page, px, ms); }

const ENTRY = '/facts/gita-2-47-results';
const IS_ASHA = /shankara/i; // how Asha's post is found again
const TYPED = {
  name: 'asha iyer',
  post: 'shankaracharya bhasya on this verse says do ur work but dont crave for the fruit. it doesnt say dont expect anything',
  ref: 'shankara bhasya gita 2.47',
  review: 'checked the bhasya, its correct',
  nominate: 'i read gita with shankara bhasya for 6 yrs. can check sanskrit',
  welcome: 'welcome asha. review session on saturday',
};
const ROLE = { super: '#7a1f2b', admin: '#5b3a8c', mod: '#b4520f', rev: '#1f5fa8', contrib: '#5f5a52', site: '#7a3b12' };

const SCENES = {
  open: () => scene('open', null, async (page, say) => {
    await go(page, '/');
    await card(page, 'Sanatan Facts', 'What the sources of Sanatana Dharma actually say', ROLE.site, 3200);
    await say('open-1');
    let s = say('open-2'); await drift(page, 500, 9000); await s;
    s = say('open-3'); await drift(page, 700, 10000); await s;
  }),

  reading: () => scene('reading', null, async (page, say) => {
    await go(page, '/');
    await card(page, 'Reading comfortably', 'Larger text, light or dark', ROLE.site);
    const v = page.locator('[class*=vandana]').first();
    await point(page, v); await say('reading-1');
    let s = say('reading-2');
    await click(page, page.locator('[data-size="+"]')); await sleep(2500);
    await click(page, page.locator('[data-size="+"]')); await s;
    s = say('reading-3');
    await click(page, page.locator('[data-theme-toggle]')); await sleep(3000);
    await click(page, page.locator('[data-theme-toggle]')); await s;
    await click(page, page.locator('[data-size="-"]')); await click(page, page.locator('[data-size="-"]'));
  }),

  search: () => scene('search', null, async (page, say) => {
    await go(page, '/');
    await card(page, 'Search, four ways', 'A word, a typo, Devanagari, or a question', ROLE.site);
    const q = page.locator('#home-q');
    const ask = async (id, text) => {
      const s = say(id);
      await click(page, q); await page.keyboard.press('Meta+A'); await page.keyboard.press('Backspace');
      await type(page, q, text); await sleep(1500); await s;
    };
    await point(page, q);
    await ask('search-1', 'karma');
    await ask('search-2', 'krisna');
    await ask('search-3', 'कर्म');
    await ask('search-4', 'why we fast');
  }),

  entry: () => scene('entry', null, async (page, say) => {
    await go(page, '/dictionary/karma');
    await card(page, 'Anatomy of an entry', 'Every entry has the same shape', ROLE.site);
    await say('entry-1');
    let s = say('entry-2'); await glide(page, 'table.keyfacts'); await s;
    s = say('entry-3'); await page.evaluate(() => { const h = [...document.querySelectorAll('h2')].find((e) => e.textContent.trim() === 'Verses'); h?.setAttribute('data-x', 'verses'); });
    await glide(page, '[data-x=verses]'); await drift(page, 300, 4000); await s;
    s = say('entry-4'); await glide(page, 'details.howchecked'); await click(page, page.locator('details.howchecked summary')); await s;
    s = say('entry-5'); await glide(page, '#misconceptions'); await drift(page, 600, 9000); await s;
    s = say('entry-6'); await glide(page, '#faq'); await sleep(4000); await glide(page, '#sources'); await drift(page, 400, 6000); await s;
    s = say('entry-7'); await glide(page, '#history'); await s;
  }),

  question: () => scene('question', null, async (page, say) => {
    await go(page, '/dictionary/karma');
    await glide(page, '[data-qc]', 1000);
    const qc = page.locator('[data-qc]').first();
    const s = say('question-1');
    await sleep(5500);
    for (const a of ['yes', 'no', 'more']) { await point(page, qc.locator(`[data-act=${a}]`)); await sleep(1500); }
    await s;
    await say('question-2');
  }),

  gita: () => scene('gita', null, async (page, say) => {
    await go(page, ENTRY);
    await card(page, 'One contribution, start to finish', 'Bhagavad Gītā 2.47', ROLE.site);
    await say('gita-1');
    const s = say('gita-2'); await drift(page, 600, 6000); await glide(page, '[data-talk]', 2000); await s;
  }),

  joins: () => scene('joins', null, async (page, say) => {
    await go(page, '/me?join=1');
    await card(page, 'Asha joins', 'No password: just an email address', ROLE.contrib);
    await say('joins-1');
    let s = say('joins-2');
    await click(page, page.locator('details.em-signin summary:visible').first());
    await type(page, page.locator('[data-em-ask] input[name=email]:visible').first(), email('asha'));
    const since = Date.now() - 1000;
    await click(page, page.locator('[data-em-ask] button:visible').first());
    await s;
    const m = await page.__cut(() => waitMail('asha', /sign-in code/i, since));
    s = say('joins-3'); const close = await openMail(page, 'asha', m); await s; await close();
    s = say('joins-4');
    await type(page, page.locator('[data-em-code] input[name=otp]:visible').first(), codeOf(m));
    await type(page, page.locator('[data-em-code] input[name=name]:visible').first(), TYPED.name);
    const signedIn = page.waitForResponse((r) => r.url().includes('/api/auth/sign-in/email-otp'), { timeout: 20000 });
    await click(page, page.locator('[data-em-code] button.primary:visible').first());
    const sr = await signedIn; if (!sr.ok()) throw new Error(`sign-in failed: ${sr.status()} ${(await sr.text()).slice(0, 200)}`);
    await sleep(2500);
    await page.__cut(() => page.reload({ waitUntil: 'networkidle' })); await s;
    s = say('joins-5'); await point(page, page.locator('[data-rolebar]')); await s;
    await page.context().storageState({ path: stateFile('asha') }); // later scenes continue as Asha
  }),

  contributes: () => scene('contributes', 'asha', async (page, say) => {
    await go(page, ENTRY);
    const qc = page.locator('[data-qc]').first();
    await point(page, qc);
    let s = say('contributes-1'); await sleep(2500); await click(page, qc.locator('[data-act=more]')); await s;
    const form = qc.locator('[data-form]');
    s = say('contributes-2'); await type(page, form.locator('textarea[name=text]'), TYPED.post); await s;
    s = say('contributes-3');
    for (const b of ['primary', 'tradition', 'knowhow']) { const r = form.locator(`input[name=basis][value=${b}]`); if (await r.count()) { await point(page, r); await sleep(1200); } }
    await click(page, form.locator('input[name=basis][value=primary]'));
    await type(page, form.locator('input[name=reference]'), TYPED.ref); await s;
    const since = Date.now() - 1000;
    s = say('contributes-4'); await click(page, form.locator('button[type=submit]')); await sleep(2000); await point(page, qc.locator('.qc-done')); await s;
    const m = await page.__cut(() => waitMail('asha', /received|thank/i, since).catch(() => null));
    if (m) { s = say('contributes-5'); const close = await openMail(page, 'asha', m); await s; await close(); }
    await go(page, '/me#posts');
    s = say('contributes-6'); await drift(page, 300, 3000); await s;
  }),

  'other-ways': () => scene('other-ways', null, async (page, say) => {
    await go(page, '/contribute');
    const s = say('other-ways-1'); await drift(page, 500, 5000); await drift(page, 400, 5000); await s;
  }),

  votes: () => scene('votes', 'meera', async (page, say) => {
    await go(page, ENTRY);
    await card(page, 'The community weighs in', 'Signed-in readers see posts awaiting review', ROLE.rev);
    const pend = page.locator('[data-pending-list] li').filter({ hasText: IS_ASHA }).first();
    await point(page, pend);
    const s = say('votes-1'); await sleep(5000);
    const up = pend.locator('[data-dir="1"]').first(); if (await up.count()) await click(page, up);
    await s;
    await say('votes-2');
  }),

  reviewer: () => scene('reviewer', 'ravi', async (page, say) => {
    await go(page, '/admin#submissions');
    await card(page, 'The volunteer desk', 'Reviewers sign off, oldest first', ROLE.rev);
    let s = say('reviewer-1'); await point(page, page.locator('[data-rolebar]').first()); await s;
    s = say('reviewer-2'); await point(page, page.locator('[data-sub-table]')); await drift(page, 250, 3000); await s;
    s = say('reviewer-3');
    await type(page, page.locator('[data-sub-filters] input[name=entry]'), 'gita'); await sleep(800);
    await click(page, page.locator('[data-sub-table] tbody tr').filter({ hasText: IS_ASHA }).locator('[data-open]').first());
    await s;
    const f = page.locator('[data-signoff]');
    s = say('reviewer-4');
    await click(page, f.locator('input[value=approve]'));
    await type(page, f.locator('textarea[name=note]'), TYPED.review);
    const signed = page.waitForResponse((r) => r.url().includes('/api/admin/submissions') && r.request().method() === 'POST' && r.request().postData()?.includes('"signoff"'), { timeout: 15000 });
    await click(page, f.locator('button.primary'));
    const res = await signed; if (!res.ok()) throw new Error(`sign-off failed: ${res.status()}`);
    await s;
    await say('reviewer-5');
  }),

  decided: () => scene('decided', 'asha', async (page, say) => {
    // Meera and Kiran sign off off camera, which decides the item.
    const since = Date.now() - 15 * 60000; // the "accepted" mail, even if a retried scene already decided it
    await page.__cut(async () => {
    const { items } = await as('ravi', '/api/admin/submissions', { op: 'list', scope: 'pending' });
    const id = items.find((x) => IS_ASHA.test(x.text))?.id;
    if (id) for (const k of ['meera', 'kiran']) await as(k, '/api/admin/submissions', { op: 'signoff', ids: [id], vote: 'approve', note: 'agree, the commentary supports this' }).catch((e) => console.log(e.message));
    });
    await go(page, ENTRY);
    await card(page, 'Accepted', 'Asha hears back, and gets the credit', ROLE.contrib);
    const m = await page.__cut(() => waitMail('asha', /accepted/i, since).catch(() => null));
    if (m) { const s = say('decided-1'); const close = await openMail(page, 'asha', m); await s; await close(); }
    await page.__cut(() => page.reload({ waitUntil: 'networkidle' }));
    let s = say('decided-2'); await glide(page, '[data-talk]'); await s;
    s = say('decided-3'); await glide(page, '#history'); await s;
    await go(page, '/contributors');
    s = say('decided-4'); const me = page.getByText(/asha iyer/i).first(); if (await me.count()) await point(page, me); else await drift(page, 300, 3000); await s;
  }),

  moderator: () => scene('moderator', 'dev', async (page, say) => {
    await go(page, '/admin#submissions');
    await card(page, 'Moderators', 'Spam, reports and review sessions', ROLE.mod);
    let s = say('moderator-1'); await point(page, page.locator('[data-rolebar]').first()); await s;
    s = say('moderator-2'); const note = page.locator('[data-spam-note]'); if (await note.isVisible()) await point(page, note); await s;
    s = say('moderator-3');
    await page.locator('[data-sub-filters] select[name=status]').selectOption('spam'); await sleep(600);
    await type(page, page.locator('[data-sub-filters] input[name=q]'), 'rankboost');
    await click(page, page.locator('[data-sub-table] [data-open]').first());
    await s;
    s = say('moderator-4'); const btn = page.locator('[data-spam="confirm"]'); await sleep(1500); if (await btn.count()) await click(page, btn); await s;
    await go(page, '/admin#drives');
    await say('moderator-5');
  }),

  'help-needed': () => scene('help-needed', 'asha', async (page, say) => {
    await go(page, '/help-needed');
    await card(page, 'Becoming a volunteer', 'Asha wants to do more', ROLE.contrib);
    const s = say('help-needed-1'); await drift(page, 500, 5000); await drift(page, 500, 4000); await s;
  }),

  nominates: () => scene('nominates', 'asha', async (page, say) => {
    await go(page, '/me#nominate');
    const f = page.locator('[data-nom-form]');
    let s = say('nominates-1');
    await click(page, f.locator('input[name=roles][value=reviewer]'));
    await type(page, f.locator('textarea[name=statement]'), TYPED.nominate);
    const lang = f.locator('input[name=lang]').first(); if (await lang.count()) await click(page, lang);
    await s;
    s = say('nominates-2'); await click(page, f.locator('button[type=submit]')); await sleep(1500); await s;
  }),

  administrator: () => scene('administrator', 'lata', async (page, say) => {
    await go(page, '/admin#nominations');
    await card(page, 'Administrators', 'Nominations and roles', ROLE.admin);
    let s = say('administrator-1'); await point(page, page.locator('[data-rolebar]').first()); await s;
    const nom = page.locator('[data-nom]').filter({ hasText: /asha/i }).first();
    s = say('administrator-2');
    await point(page, nom);
    await type(page, nom.locator('textarea[name=note]'), TYPED.welcome);
    await click(page, nom.locator('button[value=approve]'));
    await sleep(1000); await s;
  }),

  'new-role': () => scene('new-role', 'asha', async (page, say) => {
    await go(page, '/');
    await page.evaluate(() => { try { sessionStorage.clear(); } catch {} }); await page.__cut(() => page.reload({ waitUntil: 'networkidle' }));
    const m = (await inbox('asha')).mail.find((x) => /reviewer|welcome|nomination/i.test(x.subject));
    let s = say('new-role-1');
    if (m) { const close = await openMail(page, 'asha', m); await sleep(4500); await close(); }
    await point(page, page.locator('[data-rolebar]')); await s;
    s = say('new-role-2'); await click(page, page.locator('[data-acct-toggle]').first()); await sleep(2500);
    const desk = page.locator('[data-acct-desk]').first(); if (await desk.isVisible()) await point(page, desk); await s;
  }),

  clarifications: () => scene('clarifications', null, async (page, say) => {
    await go(page, '/clarifications');
    await card(page, 'Clarifications', 'What is being said, beside what the texts say', ROLE.site);
    let s = say('clarifications-1'); await drift(page, 700, 9000); await s;
    s = say('clarifications-2'); await drift(page, 500, 5000); await s;
  }),

  ai: () => scene('ai', null, async (page, say) => {
    await go(page, '/for-llms');
    await card(page, 'Why it matters for AI', 'Open data, with every source', ROLE.site);
    let s = say('ai-1'); await drift(page, 700, 9000); await s;
    s = say('ai-2'); await drift(page, 400, 4000); await s;
  }),

  nalanda: () => scene('nalanda', null, async (page, say) => {
    await go(page, '/digital-nalanda');
    await card(page, 'Digital Nalanda', 'A free library of the texts themselves', ROLE.site);
    let s = say('nalanda-1'); await drift(page, 700, 9000); await s;
    s = say('nalanda-2'); await drift(page, 400, 4000); await s;
  }),

  close: () => scene('close', null, async (page, say) => {
    await go(page, '/');
    await say('close-1');
    await card(page, 'sanatanfacts.online', 'Curated by everyone · credited to everyone', ROLE.super, 3500);
  }),
};
const ORDER = Object.keys(SCENES);

browser = await chromium.launch();
const pick = process.argv.slice(2);
for (const n of ORDER) {
  if (pick.length && !pick.includes(n)) continue;
  console.log('scene', n);
  for (let i = 0; ; i++) { // one retry: the network here drops now and then
    try { await SCENES[n](); break; } catch (e) { if (i) throw e; console.log('retrying scene', n, String(e.message).split('\n')[0]); }
  }
}
await browser.close();

// ---------- stitch: cut dead time from each scene, join them, and record when each beat starts ----------
const metas = fs.readdirSync(OUT).filter((f) => /^\d\d-.+\.json$/.test(f)).sort();
const dur = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim());
let offset = 0; const all = [], parts = [];
for (const mf of metas) {
  const meta = JSON.parse(fs.readFileSync(path.join(OUT, mf), 'utf8'));
  const src = path.join(OUT, mf.replace(/json$/, 'webm')); if (!fs.existsSync(src)) continue;
  const cuts = meta.cuts.filter(([a, b]) => b - a > 0.05).sort((x, y) => x[0] - y[0]);
  const keep = cuts.length ? cuts.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join('+') : '0';
  const part = path.join(OUT, mf.replace(/json$/, 'cut.mp4'));
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', src, '-vf', `select='not(${keep})',setpts=N/FRAME_RATE/TB,fps=30`, '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', part]);
  const removed = (t) => cuts.reduce((s, [a, b]) => s + Math.max(0, Math.min(b, t) - a), 0);
  for (const l of meta.lines) all.push({ id: l.id, scene: meta.scene, at: +(offset + l.t - removed(l.t)).toFixed(3) });
  parts.push(part); offset += dur(part);
}
fs.writeFileSync(path.join(OUT, 'list.txt'), parts.map((f) => `file '${f}'`).join('\n'));
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(OUT, 'list.txt'), '-c', 'copy', path.join(OUT, 'walkthrough.mp4')]);
fs.writeFileSync(path.join(OUT, 'lines.json'), JSON.stringify(all, null, 1));
console.log('done', Math.round(offset), 's,', all.length, 'beats');
