// Review-queue CLI for the review-drive agent (agent/VALIDATOR.md). Reads Upstash creds from env (.env.local via `vercel env pull`).
//   node scripts/queue.mjs list                      → pending submissions as JSON
//   node scripts/queue.mjs decide <id> <accepted|partial|rejected> "<note>"
import fs from 'node:fs';
if (fs.existsSync('.env.local')) for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const m = l.match(/^([A-Z0-9_]+)="?(.*?)"?$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const URL_ = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
if (!URL_ || !TOKEN) { console.error('Missing KV_REST_API_URL / KV_REST_API_TOKEN (run: vercel env pull .env.local --yes)'); process.exit(1); }
const redis = async (...cmds) => {
  const r = await fetch(`${URL_}/pipeline`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(cmds) });
  return (await r.json()).map((x) => { if (x.error) throw new Error(x.error); return x.result; });
};
const [cmd, id, status, note = ''] = process.argv.slice(2);
if (cmd === 'list') {
  const [ids] = await redis(['LRANGE', 'queue:pending', 0, 99]);
  const vals = ids.length ? (await redis(['MGET', ...ids.map((i) => `sub:${i}`)]))[0] : [];
  console.log(JSON.stringify(vals.filter(Boolean).map((v) => JSON.parse(v)), null, 2));
} else if (cmd === 'decide' && id && ['accepted', 'partial', 'rejected'].includes(status)) {
  const [raw] = await redis(['GET', `sub:${id}`]);
  if (!raw) { console.error('no such submission'); process.exit(1); }
  const s = { ...JSON.parse(raw), status, note: note.slice(0, 600), decided: new Date().toISOString() };
  await redis(['SET', `sub:${id}`, JSON.stringify(s)], ['LREM', 'queue:pending', 0, id], ['HINCRBY', `user:${s.contributor}`, status, 1]);
  console.log(`decided ${id}: ${status}`);
} else { console.error('usage: list | decide <id> <accepted|partial|rejected> "<note>"'); process.exit(1); }
