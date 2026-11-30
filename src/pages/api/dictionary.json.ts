import type { APIRoute } from 'astro';
import { terms, termRecord } from '../../lib/data';
import { SITE } from '../../site.config';
export const GET: APIRoute = async () => {
  const T = (await terms()).map(termRecord);
  return Response.json({ source: SITE.name, url: `${SITE.url}/dictionary`, license: SITE.license, generated: new Date().toISOString(), count: T.length, terms: T });
};
