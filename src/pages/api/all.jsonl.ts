import type { APIRoute } from 'astro';
import { facts, terms, factRecord, termRecord } from '../../lib/data';
export const GET: APIRoute = async () => {
  const lines = [...(await facts()).map(factRecord), ...(await terms()).map(termRecord)].map((r) => JSON.stringify(r)).join('\n') + '\n';
  return new Response(lines, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8' } });
};
