import type { APIRoute } from 'astro';
import { facts, factRecord } from '../../lib/data';
import { SITE } from '../../site.config';
export const GET: APIRoute = async () => {
  const F = (await facts()).map(factRecord);
  return Response.json({ source: SITE.name, url: SITE.url, license: SITE.license, generated: new Date().toISOString(), count: F.length, facts: F });
};
