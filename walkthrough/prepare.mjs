// Prepares the walkthrough on the live site: grants demo roles (direct invites), signs every demo person in
// through the real emailed-code flow (codes read from the demo inbox), and seeds a few posts so the desk has
// something to show. Asha is left signed out: she joins on camera.
// Usage: SF_ENV=… SF_DEMO_KEY=… node prepare.mjs
import fs from 'node:fs';
import path from 'node:path';
import { PEOPLE, STATE, invite, apiSignIn, as, sleep } from './lib.mjs';
const idsFile = path.join(STATE, 'ids.json');
const ids = fs.existsSync(idsFile) ? JSON.parse(fs.readFileSync(idsFile, 'utf8')) : {};

const only = process.argv.slice(2);
const who = Object.keys(PEOPLE).filter((k) => !PEOPLE[k].live && (!only.length || only.includes(k)));

for (const k of Object.keys(PEOPLE)) await invite(k); // invites are claimed at first sign-in (Asha has none)
console.log('invites set');

for (const [i, k] of who.entries()) {
  if (i) await sleep(22000); // the site allows 3 sign-ins a minute
  await apiSignIn(k);
  ids[k] = (await as(k, '/api/me', {})).profile.contributor; // also claims the invite → roles
  fs.writeFileSync(idsFile, JSON.stringify(ids), { mode: 0o600 });
  console.log('signed in', k);
}

if (!only.length || only.includes('seed')) {
  const sub = (k, target, kind, text, fields = {}, links = []) => as(k, '/api/submit', { target, kind, text, fields, links, files: [] });
  await sub('sunil', 'facts/33-crore-gods', 'source', 'The word koṭi in "trayastriṃśat koṭi" means "type" or "group", so the 33 are kinds of devas: 8 Vasus, 11 Rudras, 12 Ādityas, Indra and Prajāpati, as listed in Bṛhadāraṇyaka Upaniṣad 3.9.2.', { basis: 'primary', reference: 'Bṛhadāraṇyaka Upaniṣad 3.9.2' });
  await sleep(1500);
  await sub('sunil', 'dictionary/ahimsa', 'insight', 'Ahiṃsā is listed first among the yamas in Yoga Sūtra 2.30, before satya and asteya.', { basis: 'primary', reference: 'Yoga Sūtra 2.30' }).catch((e) => console.log('skip ahimsa:', e.message));
  await sleep(1500);
  await sub('promo', 'new', 'insight', 'Dear website owner, our digital marketing agency offers SEO services and quality backlinks to get your site on Google first page. Increase your traffic and leads today! Reply with YES for our price list and special offer.');
  console.log('seeded posts');
}
console.log('ready');
