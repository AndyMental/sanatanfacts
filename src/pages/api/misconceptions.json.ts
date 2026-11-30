import type { APIRoute } from 'astro';
import { allMisconceptions } from '../../lib/data';
import { SITE } from '../../site.config';
export const GET: APIRoute = async () => {
  const items = (await allMisconceptions()).map((m) => ({ ...m, url: `${SITE.url}${m.href}` }));
  return Response.json({ source: SITE.name, license: SITE.license, generated: new Date().toISOString(), count: items.length, misconceptions: items });
};
