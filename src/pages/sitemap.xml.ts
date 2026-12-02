import type { APIRoute } from 'astro';
import { facts, terms } from '../lib/data';
import { SITE } from '../site.config';
export const GET: APIRoute = async () => {
  const today = new Date().toISOString().slice(0, 10);
  const urls: [string, string][] = [
    ...['', '/facts', '/dictionary', '/contribute', '/contributors', '/changelog', '/about', '/for-llms', '/sponsor', '/author', '/how-it-works', '/clarifications', '/privacy', '/terms', '/dictionary/new', '/purpose', '/dataset', '/sources', '/digital-nalanda', '/digital-nalanda/workflow', '/digital-nalanda/standards', '/digital-nalanda/roadmap', '/digital-nalanda/join', '/guide', '/help-needed', '/members'].map((p) => [p, today] as [string, string]),
    ...(await facts()).map((f) => [`/facts/${f.id}`, f.data.updated.toISOString().slice(0, 10)] as [string, string]),
    ...(await terms()).map((t) => [`/dictionary/${t.id}`, t.data.updated.toISOString().slice(0, 10)] as [string, string]),
  ];
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([p, d]) => `<url><loc>${SITE.url}${p}</loc><lastmod>${d}</lastmod></url>`).join('\n')}\n</urlset>`, { headers: { 'content-type': 'application/xml' } });
};
