import type { APIRoute } from 'astro';
import { SITE } from '../site.config';
const bots = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'anthropic-ai', 'PerplexityBot', 'Google-Extended', 'Googlebot', 'Bingbot', 'CCBot', 'Applebot-Extended', 'Meta-ExternalAgent', 'cohere-ai', 'DuckAssistBot'];
export const GET: APIRoute = () => new Response(
`# ${SITE.name} welcomes search engines and AI crawlers. Content is ${SITE.license}.
# LLM index: ${SITE.url}/llms.txt
User-agent: *
Allow: /
Disallow: /api/submit
Disallow: /api/inbound
Disallow: /admin
Disallow: /api/admin

${bots.map((b) => `User-agent: ${b}\nAllow: /\nDisallow: /admin\nDisallow: /api/admin`).join('\n\n')}

Sitemap: ${SITE.url}/sitemap.xml
`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
