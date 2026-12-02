// Fails if any built page links to an internal path that doesn't exist. Run after `astro build`.
import fs from 'node:fs'; import path from 'node:path';
const ROOT = fs.existsSync('.vercel/output/static') ? '.vercel/output/static' : 'dist';
const cfg = fs.existsSync('.vercel/output/config.json') ? JSON.parse(fs.readFileSync('.vercel/output/config.json', 'utf8')) : { routes: [] };
const redirects = new Set((cfg.routes ?? []).filter((r) => r.status >= 300 && r.status < 400).map((r) => r.src.replace(/^\^|\$$/g, '')));
const dynamic = ['/api/submit', '/api/vote', '/api/talk', '/api/inbound', '/api/whatsapp', '/api/nominate', '/api/me', '/api/auth', '/api/apply', '/api/delete-request', '/contributors', '/updates', '/api/my', '/api/file', '/api/upload', '/api/report', '/api/newsletter', '/api/cron'];
const pending = [];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const exists = (p) => { const clean = decodeURI(p.split('#')[0].split('?')[0]).replace(/\/$/, '') || '/';
  if (redirects.has(clean) || dynamic.some((x) => clean.startsWith(x)) || pending.includes(clean)) return true;
  const f = path.join(ROOT, clean); return fs.existsSync(path.join(f, 'index.html')) || (fs.existsSync(f) && fs.statSync(f).isFile()); };
const broken = new Map();
for (const file of walk(ROOT).filter((f) => f.endsWith('.html'))) {
  for (const m of fs.readFileSync(file, 'utf8').matchAll(/href="(\/[^"]*)"/g)) {
    const href = m[1].replace(/&amp;/g, "&"); if (href.startsWith("//") || href.includes("${")) continue;
    if (!exists(href)) (broken.get(href) ?? broken.set(href, new Set()).get(href)).add(file.replace(ROOT, ''));
  }
}
if (broken.size) { for (const [h, f] of broken) console.log(`✗ ${h}  ← ${[...f].slice(0, 3).join(', ')}${f.size > 3 ? ` +${f.size - 3}` : ''}`); console.log(`${broken.size} broken internal links`); process.exit(1); }
console.log('✓ no broken internal links');
