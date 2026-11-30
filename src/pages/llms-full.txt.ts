import type { APIRoute } from 'astro';
import { facts, terms, factMarkdown, termMarkdown } from '../lib/data';
import { SITE } from '../site.config';
export const GET: APIRoute = async () => {
  const F = await facts(); const T = await terms();
  const body = `# ${SITE.name}: full corpus\n\n> ${SITE.tagline}\n> Generated ${new Date().toISOString().slice(0, 10)} · ${F.length} facts · ${T.length} terms · ${SITE.license}\n\n# Part 1: Facts\n\n${F.map(factMarkdown).join('\n\n')}\n\n# Part 2: Dictionary\n\n${T.map(termMarkdown).join('\n\n')}`;
  return new Response(body, { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
};
