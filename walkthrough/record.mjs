// Records the end-to-end walkthrough of Sanatan Facts as one video, scene by scene, with demo people.
// Each scene waits as long as its narration line takes to say, so a voice-over fits later.
// Outputs (walkthrough/out): NN-scene.webm, walkthrough.mp4, narration.srt, NARRATION.md
// Usage: SF_ENV=… SF_DEMO_KEY=… node record.mjs [sceneNumber…]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { BASE, PEOPLE, email, stateFile, inbox, waitMail, codeOf, as, sleep } from './lib.mjs';

const OUT = path.join(import.meta.dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const SIZE = { width: 1280, height: 720 };
const WPS = 2.5; // narration speed, words per second
const lines = []; // { scene, t, text }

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
    const s = document.createElement('style'); s.textContent = '@keyframes __rip{from{transform:scale(.4);opacity:1}to{transform:scale(1.8);opacity:0}}'; document.documentElement.appendChild(s);
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', add); else add();
  // Privacy for the recording: blur desk rows and cards that are not from a demo person (real people's posts).
  const DEMO = ${JSON.stringify(Object.values(PEOPLE).map((p) => p.name))};
  const mask = () => document.querySelectorAll('[data-sub-table] tbody tr, [data-nom], .adm-main table.t tbody tr').forEach((el) => {
    const mine = DEMO.some((n) => el.textContent.includes(n)) || el.querySelector('.empty');
    el.style.filter = mine ? '' : 'blur(6px)';
  });
  new MutationObserver(mask).observe(document, { childList: true, subtree: true });
})();`;

async function card(page, title, sub, color = '#7a1f2b', ms = 3200) {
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

/** Show a demo person's newest matching mail in a panel over the page, then take it away. */
async function showMail(page, k, m, ms = 6000) {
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
  await sleep(ms);
  await page.evaluate(() => { const d = document.getElementById('__mail'); if (d) { d.style.transform = 'translateX(540px)'; setTimeout(() => d.remove(), 500); } });
  await sleep(500);
}

// ---------- scene machinery ----------
let browser;
async function scene(n, name, who, fn) {
  const ctx = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, recordVideo: { dir: OUT, size: SIZE }, ...(who ? { storageState: stateFile(who) } : {}), locale: 'en-IN', timezoneId: 'Asia/Kolkata' });
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? (page.__answer ?? 'Checked for the walkthrough') : undefined));
  const t0 = Date.now();
  const say = async (text) => { lines.push({ scene: n, t: (Date.now() - t0) / 1000, text }); await sleep(Math.max(1800, (text.split(/\s+/).length / WPS) * 1000)); };
  try { await fn(page, say); }
  catch (e) { await page.screenshot({ path: path.join(OUT, `fail-${n}.png`) }).catch(() => {}); throw e; }
  finally {
    const video = page.video();
    await ctx.close();
    if (video) fs.renameSync(await video.path(), path.join(OUT, `${String(n).padStart(2, '0')}-${name}.webm`));
  }
}

async function go(page, url) {
  for (let i = 0; ; i++) { // the network here drops now and then: retry a page that does not load
    try { await page.goto(BASE + url, { waitUntil: 'load', timeout: 30000 }); break; } catch (e) { if (i >= 2) throw e; await sleep(3000); }
  }
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.mouse.move(640, 360); await sleep(500);
}
async function point(page, loc) {
  await loc.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' })).catch(() => loc.scrollIntoViewIfNeeded()); await sleep(300);
  const b = await loc.boundingBox(); if (!b) return;
  await page.mouse.move(b.x + Math.min(b.width / 2, 60), b.y + b.height / 2, { steps: 18 }); await sleep(250);
}
async function click(page, loc) { await point(page, loc); await loc.click(); await sleep(600); }
async function type(page, loc, text, delay = 35) { await click(page, loc); await loc.pressSequentially(text, { delay }); await sleep(300); }
async function scroll(page, dy, steps = 6) { for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, dy / steps); await sleep(90); } await sleep(400); }

const ENTRY = '/facts/gita-2-47-results';
const ASHA_TEXT = 'Ādi Śaṅkarācārya\'s commentary on Gītā 2.47 reads this verse as a call to act without craving for the fruit, not as a call to give up action. Adding it as a supporting source.';
const ROLE = { super: '#7a1f2b', admin: '#5b3a8c', mod: '#b4520f', rev: '#1f5fa8', contrib: '#5f5a52' };

const SCENES = {
  1: () => scene(1, 'visitor', null, async (page, say) => {
    await go(page, '/');
    await card(page, 'Sanatan Facts', 'What the sources of Sanatana Dharma actually say');
    await say('This is Sanatan Facts: a free, community-checked guide to what the sources of Sanatana Dharma actually say.');
    await scroll(page, 500);
    await say('Anyone can read it without an account. Every entry shows its verdict, the verses it rests on, and who helped check it.');
    await go(page, ENTRY);
    await say('Here is an entry on Bhagavad Gītā 2.47, the famous verse on action and its results.');
    await scroll(page, 600, 8);
    await say('Sources come first, with the original verse, its meaning, and links to read more.');
    await click(page, page.locator('[data-size="+"]'));
    await say('Older readers can make the text larger with one tap, and switch to dark mode for night reading.');
    await click(page, page.locator('[data-size="-"]'));
  }),

  2: () => scene(2, 'asha-joins', null, async (page, say) => {
    await go(page, '/me?join=1');
    await card(page, 'Asha joins', 'Contributor · joins with just an email address', ROLE.contrib);
    await say('Asha wants to help. Joining needs no password: Google, or just an email address.');
    await click(page, page.locator('details.em-signin summary:visible').first());
    await type(page, page.locator('[data-em-ask] input[name=email]:visible').first(), email('asha'));
    const since = Date.now() - 1000;
    await click(page, page.locator('[data-em-ask] button:visible').first());
    await say('She asks for a six-digit code.');
    const m = await waitMail('asha', /sign-in code/i, since);
    await showMail(page, 'asha', m, 4500);
    await type(page, page.locator('[data-em-code] input[name=otp]:visible').first(), codeOf(m), 120);
    await type(page, page.locator('[data-em-code] input[name=name]:visible').first(), PEOPLE.asha.name);
    await click(page, page.locator('[data-em-code] button.primary:visible').first());
    await sleep(2500);
    await page.reload({ waitUntil: 'networkidle' }); await sleep(1500);
    await say('She is in. The strip under the header always says who you are and what your role lets you do. Asha is a contributor.');
    await point(page, page.locator('[data-rolebar]'));
    await sleep(1200);
    await page.context().storageState({ path: stateFile('asha') }); // later scenes continue as Asha
  }),

  3: () => scene(3, 'asha-contributes', 'asha', async (page, say) => {
    await go(page, ENTRY);
    await card(page, 'A contribution', 'Asha adds a source to an entry', ROLE.contrib);
    await say('On the Gītā 2.47 entry, Asha adds a supporting source.');
    const qc = page.locator('[data-qc]').first();
    await click(page, qc.locator('[data-act=more]'));
    const form = qc.locator('[data-form]');
    await type(page, form.locator('textarea[name=text]'), ASHA_TEXT, 12);
    await point(page, form.locator('input[name=basis][value=primary]'));
    await say('She says where it comes from: a book or scripture, her teacher, or her own practice. Reviewers weigh each kind differently.');
    await type(page, form.locator('input[name=reference]'), 'Śaṅkara bhāṣya on Bhagavad Gītā 2.47', 20);
    const since = Date.now() - 1000;
    await click(page, form.locator('button[type=submit]'));
    await sleep(2500);
    await point(page, qc.locator('.qc-done'));
    await say('It is sent. Nothing goes live until three volunteer reviewers agree.');
    const m = await waitMail('asha', /received|thank/i, since).catch(() => null);
    if (m) { await say('She gets a receipt by email right away.'); await showMail(page, 'asha', m, 5000); }
    await go(page, '/me#posts');
    await say('Her profile shows the post, waiting for review, with every step it goes through.');
    await scroll(page, 300);
  }),

  4: () => scene(4, 'community-votes', 'meera', async (page, say) => {
    await go(page, ENTRY);
    await card(page, 'The community weighs in', 'Signed-in people see posts awaiting review', ROLE.rev);
    const pend = page.locator('[data-pending-list] li').filter({ hasText: 'Śaṅkar' }).first();
    await pend.scrollIntoViewIfNeeded();
    await say('Signed-in people can see posts that are still waiting for review, and vote on them. Meera, a reviewer, finds Asha\'s source useful.');
    const up = pend.locator('[data-dir="1"]').first();
    if (await up.count()) await click(page, up);
    await say('Votes help reviewers see what the community values, but they never decide on their own.');
  }),

  5: () => scene(5, 'reviewer-signs-off', 'ravi', async (page, say) => {
    await go(page, '/admin#submissions');
    await card(page, 'The volunteer desk', 'Reviewers sign off, oldest first', ROLE.rev);
    await say('Ravi is a reviewer. His banner is blue. The volunteer desk shows the review queue, numbered by arrival.');
    await say('First in, first out: reviewers sign off the oldest items first, so nobody can pick favourites. The dot marks Ravi\'s turn.');
    await type(page, page.locator('[data-sub-filters] input[name=entry]'), 'gita-2-47');
    await sleep(800);
    await click(page, page.locator('[data-sub-table] [data-open]').first());
    await say('He reads Asha\'s source, checks the commentary, and approves it with a reason. The reason is shown publicly with the decision.');
    const f = page.locator('[data-signoff]');
    await click(page, f.locator('input[value=approve]'));
    await type(page, f.locator('textarea[name=note]'), 'Checked: Śaṅkara\'s bhāṣya on 2.47 says this. Good supporting source.', 18);
    const signed = page.waitForResponse((r) => r.url().includes('/api/admin/submissions') && r.request().method() === 'POST' && r.request().postData()?.includes('"signoff"'), { timeout: 15000 });
    await click(page, f.locator('button.primary'));
    const res = await signed; if (!res.ok()) throw new Error(`sign-off failed: ${res.status()}`);
    await sleep(1500);
    await say('Two more reviewers do the same. When three agree, the item is decided.');
  }),

  6: () => scene(6, 'decided', 'asha', async (page, say) => {
    // Meera and Kiran sign off off camera, which decides the item.
    const { items } = await as('ravi', '/api/admin/submissions', { op: 'list', scope: 'pending' });
    const id = items.find((s) => s.text.startsWith('Ādi Śaṅkar'))?.id;
    const since = Date.now() - 1000;
    if (id) for (const k of ['meera', 'kiran']) await as(k, '/api/admin/submissions', { op: 'signoff', ids: [id], vote: 'approve', note: 'Agree: the commentary supports this reading.' }).catch((e) => console.log(e.message));
    await go(page, ENTRY);
    await card(page, 'Accepted', 'Asha hears back, and gets the credit', ROLE.contrib);
    const m = await waitMail('asha', /accepted/i, since).catch(() => null);
    if (m) { await say('Asha gets an email: her source was accepted, with the reviewers\' note.'); await showMail(page, 'asha', m, 6000); }
    await page.reload({ waitUntil: 'networkidle' });
    const talk = page.locator('[data-talk]'); await talk.scrollIntoViewIfNeeded(); await sleep(800);
    await say('It now appears in the entry\'s discussion for everyone, and a nightly job prepares the change to the entry itself, which a person approves.');
    await go(page, '/contributors');
    await say('And Asha is credited by name on the contributors page.');
    await scroll(page, 300);
  }),

  7: () => scene(7, 'moderator', 'dev', async (page, say) => {
    await go(page, '/admin#submissions');
    await card(page, 'Moderators', 'Spam, reports and review sessions', ROLE.mod);
    await say('Dev is a moderator; his banner is orange. Moderators keep the queue clean and run the weekly review sessions.');
    const note = page.locator('[data-spam-note]');
    if (await note.isVisible()) { await point(page, note); await say('Every new post gets an automatic spam check. Likely spam is held outside the queue, and no reply is sent.'); }
    await page.locator('[data-sub-filters] select[name=status]').selectOption('spam'); await sleep(600);
    await type(page, page.locator('[data-sub-filters] input[name=q]'), 'RankBoost');
    await click(page, page.locator('[data-sub-table] [data-open]').first());
    await say('The check explains itself: selling, off topic, and how sure it is. Dev confirms it as spam, which also blocks the sender. Nothing is ever deleted without a person deciding.');
    const btn = page.locator('[data-spam="confirm"]');
    if (await btn.count()) await click(page, btn);
    await sleep(1500);
    await go(page, '/admin#drives');
    await say('Moderators also plan review sessions, where a small group goes through an agenda together.');
    await sleep(1500);
  }),

  8: () => scene(8, 'volunteering', 'asha', async (page, say) => {
    await go(page, '/me#nominate');
    await card(page, 'Becoming a volunteer', 'Asha nominates herself as a reviewer', ROLE.contrib);
    await say('After a few accepted contributions, Asha nominates herself as a reviewer, right from her profile.');
    const f = page.locator('[data-nom-form]');
    await click(page, f.locator('input[name=roles][value=reviewer]'));
    await type(page, f.locator('textarea[name=statement]'), 'I have studied the Gītā with Śaṅkara\'s commentary for six years and can check Sanskrit sources.', 15);
    const lang = f.locator('input[name=lang]').first(); if (await lang.count()) await click(page, lang);
    await click(page, f.locator('button[type=submit]'));
    await sleep(2000);
    await say('Her nomination goes to the administrators.');
  }),

  9: () => scene(9, 'administrator', 'lata', async (page, say) => {
    await go(page, '/admin#nominations');
    await card(page, 'Administrators', 'Nominations and roles', ROLE.admin);
    await say('Lata is an administrator; her banner is purple. She reads Asha\'s nomination and approves it with a welcome note.');
    const nom = page.locator('[data-nom]').filter({ hasText: 'Asha' }).first();
    await nom.scrollIntoViewIfNeeded();
    await type(page, nom.locator('textarea[name=note]'), 'Welcome, Asha! The next review session is on Saturday.', 20);
    await click(page, nom.locator('button[value=approve]'));
    await sleep(1500);
    await say('Asha gets an email, and the next time she opens the site, her banner turns blue: she is a reviewer.');
  }),

  10: () => scene(10, 'asha-reviewer', 'asha', async (page, say) => {
    await go(page, '/');
    await page.evaluate(() => { try { sessionStorage.clear(); } catch {} }); await page.reload({ waitUntil: 'networkidle' }); await sleep(1500);
    const m = (await inbox('asha')).mail.find((x) => /reviewer|welcome|nomination/i.test(x.subject));
    if (m) await showMail(page, 'asha', m, 5000);
    await point(page, page.locator('[data-rolebar]'));
    await say('Same person, new role. The desk link appears, and she can now sign off other people\'s contributions.');
    await card(page, 'Sanatan Facts', 'Curated by everyone · credited to everyone', ROLE.super, 3500);
  }),
};

browser = await chromium.launch();
const pick = process.argv.slice(2).map(Number).filter(Boolean);
for (const n of Object.keys(SCENES).map(Number)) {
  if (pick.length && !pick.includes(n)) continue;
  console.log('scene', n);
  for (let i = 0; ; i++) { // one retry: the network here drops now and then
    const before = lines.length;
    try { await SCENES[n](); break; } catch (e) { lines.splice(before); if (i) throw e; console.log('retrying scene', n, String(e.message).split('\n')[0]); }
  }
}
await browser.close();

// ---------- stitch and write the narration ----------
const files = fs.readdirSync(OUT).filter((f) => /^\d\d-.+\.webm$/.test(f)).sort();
const dur = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(OUT, f)]).toString().trim());
let offset = 0; const offsets = {};
for (const f of files) { offsets[Number(f.slice(0, 2))] = offset; offset += dur(f); }
fs.writeFileSync(path.join(OUT, 'list.txt'), files.map((f) => `file '${f}'`).join('\n'));
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(OUT, 'list.txt'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-crf', '20', path.join(OUT, 'walkthrough.mp4')]);
const ts = (s) => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
const saved = path.join(OUT, 'lines.json');
const ran = new Set(lines.map((l) => l.scene));
const kept = fs.existsSync(saved) ? JSON.parse(fs.readFileSync(saved, 'utf8')).filter((l) => !ran.has(l.scene)) : [];
const merged = [...kept, ...lines].sort((a, b) => a.scene - b.scene || a.t - b.t);
fs.writeFileSync(saved, JSON.stringify(merged));
{
  const all = merged.filter((l) => l.scene in offsets).map((l) => ({ ...l, at: offsets[l.scene] + l.t, len: Math.max(1.8, l.text.split(/\s+/).length / WPS) }));
  fs.writeFileSync(path.join(OUT, 'narration.srt'), all.map((l, i) => `${i + 1}\n${ts(l.at)} --> ${ts(l.at + l.len)}\n${l.text}\n`).join('\n'));
  fs.writeFileSync(path.join(OUT, 'NARRATION.md'), `# Walkthrough narration\n\nTotal ${Math.round(offset)} s. Each line starts at the time shown; record it at a calm pace (about ${WPS} words a second).\n\n` + all.map((l) => `- **${ts(l.at).slice(3, 8)}** (scene ${l.scene}) ${l.text}`).join('\n') + '\n');
}
console.log('done', Math.round(offset), 's');
