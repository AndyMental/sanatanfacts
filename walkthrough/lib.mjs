// Shared helpers for the walkthrough scripts. Secrets come from files outside the repo:
//   SF_ENV        path to a `vercel env pull` file (KV_REST_API_URL / KV_REST_API_TOKEN for direct invites)
//   SF_DEMO_KEY   optional: path to a file holding DEMO_INBOX_KEY (reads the demo inbox over the API; without it,
//                 the demo mailbox is read from Redis directly)
// Nothing secret is ever printed.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

export const BASE = process.env.SF_BASE ?? 'https://sanatanfacts.online';
export const HOST = new URL(BASE).hostname;
export const STATE = path.join(import.meta.dirname, '.state');
fs.mkdirSync(STATE, { recursive: true, mode: 0o700 });

const env = process.env.SF_ENV ? Object.fromEntries(fs.readFileSync(process.env.SF_ENV, 'utf8').split('\n')
  .filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '')]; })) : {};
const demoKey = () => fs.readFileSync(process.env.SF_DEMO_KEY ?? '', 'utf8').trim();

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The cast. `roles` are granted with a direct invite before their first sign-in. */
export const PEOPLE = {
  asha:  { name: 'Asha Iyer', roles: [], live: true },             // joins on camera
  sunil: { name: 'Sunil Rao', roles: [] },                          // earlier contributor (seed posts)
  ravi:  { name: 'Ravi Menon', roles: ['reviewer'] },
  meera: { name: 'Meera Joshi', roles: ['reviewer'] },
  kiran: { name: 'Kiran Desai', roles: ['reviewer'] },
  dev:   { name: 'Dev Kulkarni', roles: ['moderator'] },
  lata:  { name: 'Lata Nair', roles: ['platform-admin'] },
  gopal: { name: 'Gopal Bhat', roles: ['data-steward'] },           // cleans up afterwards
  uma:   { name: 'Uma Pillai', roles: ['data-steward'] },           // purges Gopal at the end
  promo: { name: 'RankBoost Digital', roles: [] },                  // sends the spam pitch
};
export const email = (k) => `demo-${k}@sanatanfacts.online`;

export async function redis(...cmds) {
  if (!env.KV_REST_API_URL) throw new Error('Set SF_ENV to a vercel env pull file');
  const r = await fetch(`${env.KV_REST_API_URL}/pipeline`, { method: 'POST', headers: { authorization: `Bearer ${env.KV_REST_API_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(cmds) });
  if (!r.ok) throw new Error(`redis ${r.status}`);
  return (await r.json()).map((x) => x.result);
}

export async function invite(k) {
  const roles = PEOPLE[k].roles; if (!roles.length) return;
  const key = 'invite:' + crypto.createHash('sha256').update(email(k)).digest('hex').slice(0, 32);
  await redis(['SET', key, JSON.stringify({ roles, by: 'walkthrough', at: new Date().toISOString(), note: 'demo walkthrough' }), 'EX', 86400 * 3]);
}

export async function inbox(k) {
  if (!process.env.SF_DEMO_KEY) { // no inbox key: read the demo mailbox straight from Redis (same data the API serves)
    const [rows] = await redis(['LRANGE', `demo:mail:demo-${k}`, 0, 49]);
    return { mail: (rows ?? []).map((r) => JSON.parse(r)) };
  }
  const r = await fetch(`${BASE}/api/demo/inbox`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-demo-key': demoKey() }, body: JSON.stringify({ who: `demo-${k}` }) });
  if (!r.ok) throw new Error(`inbox ${r.status}`);
  return JSON.parse(await r.text(), (key, v) => v);
}

/** Wait for a new mail (newer than `since`) whose subject matches `re`. */
export async function waitMail(k, re, since = 0, tries = 30) {
  for (let i = 0; i < tries; i++) {
    const { mail } = await inbox(k);
    const m = mail.find((x) => Date.parse(x.at) > since && re.test(x.subject));
    if (m) return m;
    await sleep(3000);
  }
  throw new Error(`no mail for ${k} matching ${re}`);
}

export const codeOf = (m) => m.text.match(/\b(\d{6})\b/)?.[1];

/** Sign in through the real email-code flow (no UI) and return the session cookie as Playwright storage state. */
export async function apiSignIn(k) {
  const since = Date.now() - 1000;
  const authPost = async (p, body) => { // the site allows only a few sign-in calls a minute: wait and retry
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${BASE}/api/auth${p}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify(body) });
      if (r.status !== 429) return r;
      await sleep(30000);
    }
    throw new Error(`rate limited ${p}`);
  };
  const send = await authPost('/email-otp/send-verification-otp', { email: email(k), type: 'sign-in' });
  if (!send.ok) throw new Error(`send code ${k}: ${send.status}`);
  const otp = codeOf(await waitMail(k, /sign-in code/i, since));
  const r = await authPost('/sign-in/email-otp', { email: email(k), otp, name: PEOPLE[k].name });
  if (!r.ok) throw new Error(`sign in ${k}: ${r.status}`);
  const cookies = r.headers.getSetCookie().map((c) => {
    const [pair, ...attrs] = c.split(';'); const i = pair.indexOf('=');
    const a = Object.fromEntries(attrs.map((x) => x.trim().split('=')).map(([n, v]) => [n.toLowerCase(), v ?? true]));
    return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: HOST, path: a.path ?? '/', httpOnly: 'httponly' in a, secure: 'secure' in a, sameSite: 'Lax', expires: a['max-age'] ? Math.floor(Date.now() / 1000) + Number(a['max-age']) : -1 };
  });
  const state = { cookies, origins: [] };
  fs.writeFileSync(path.join(STATE, `${k}.json`), JSON.stringify(state), { mode: 0o600 });
  return state;
}

export const stateFile = (k) => path.join(STATE, `${k}.json`);

/** Call a site API as a demo person (uses their saved session). */
export async function as(k, apiPath, body) {
  const st = JSON.parse(fs.readFileSync(stateFile(k), 'utf8'));
  const cookie = st.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const r = await fetch(`${BASE}${apiPath}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, cookie }, body: JSON.stringify(body ?? {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${k} ${apiPath}: ${r.status} ${j.error ?? ''}`);
  return j;
}
