import type { APIRoute } from 'astro';
import { facts } from '../lib/data';
import { SITE, VERDICTS } from '../site.config';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const GET: APIRoute = async () => {
  const items = (await facts()).slice(0, 50).map((f) => `<item><title>${esc(`[${VERDICTS[f.data.verdict].label}] ${f.data.title}`)}</title><link>${SITE.url}/facts/${f.id}</link><guid>${SITE.url}/facts/${f.id}</guid><pubDate>${f.data.updated.toUTCString()}</pubDate><category>${f.data.category}</category><description>${esc(f.data.summary)}</description></item>`).join('\n');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${SITE.name}</title><link>${SITE.url}</link><description>${esc(SITE.tagline)}</description><language>en</language>\n${items}\n</channel></rss>`, { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
};
