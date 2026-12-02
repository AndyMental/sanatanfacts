// Removes every demo person and everything they left (posts, votes, nominations, roles, accounts) with the
// site's own purge, run by the two demo data stewards (Gopal purges everyone else, then Uma purges Gopal).
// Then deletes the demo inbox keys and the saved sessions. Usage: SF_ENV=… SF_DEMO_KEY=… node cleanup.mjs
import fs from 'node:fs';
import path from 'node:path';
import { PEOPLE, STATE, stateFile, as, redis } from './lib.mjs';

const idsFile = path.join(STATE, 'ids.json');
const ids = fs.existsSync(idsFile) ? JSON.parse(fs.readFileSync(idsFile, 'utf8')) : {};
for (const k of Object.keys(PEOPLE)) {
  if (!fs.existsSync(stateFile(k))) continue;
  try { ids[k] = (await as(k, '/api/me', {})).profile.contributor; } catch (e) { if (!ids[k]) console.log('no id for', k, e.message); }
}
console.log('found', Object.keys(ids).join(', '));
const purge = async (by, k) => {
  const r = await as(by, '/api/admin/people', { op: 'purge', contributor: ids[k], note: 'Demo walkthrough cleanup' });
  console.log('purged', k, r.submissions ?? '', 'posts');
};
for (const k of Object.keys(ids)) if (k !== 'gopal' && k !== 'uma') await purge('gopal', k).catch((e) => console.log('purge', k, e.message));
if (ids.gopal && ids.uma) await purge('uma', 'gopal').catch((e) => console.log('purge gopal', e.message));
// The last steward (Uma) made no posts: remove her account and role keys directly.
if (ids.uma) {
  const c = ids.uma;
  await redis(['DEL', `roles:${c}`, `profile:${c}`, `user:${c}`, `email:${c}`, `subs:by:${c}`, `prefs:${c}`, `digest:${c}`], ['SREM', 'role:data-steward', c], ['SREM', 'digest:who', c], ['HDEL', 'pod', c]);
  const env = Object.fromEntries(fs.readFileSync(process.env.SF_ENV, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '')]; }));
  const { createRequire } = await import('node:module');
  const { Pool } = createRequire(new URL('../package.json', import.meta.url))('pg');
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 1 });
  const u = (await pool.query('SELECT id FROM "user" WHERE email=$1', ['demo-uma@sanatanfacts.online'])).rows[0];
  if (u) { await pool.query('DELETE FROM "session" WHERE "userId"=$1', [u.id]); await pool.query('DELETE FROM "account" WHERE "userId"=$1', [u.id]); await pool.query('DELETE FROM "user" WHERE id=$1', [u.id]); }
  await pool.end();
  console.log('removed uma');
}
await redis(['SREM', 'blocked', ...Object.values(ids)], ['SREM', 'spam:senders', ...Object.values(ids)]);
const keys = Object.keys(PEOPLE).map((k) => `demo:mail:demo-${k}`);
await redis(['DEL', ...keys]);
fs.rmSync(STATE, { recursive: true, force: true });
console.log('cleaned');
