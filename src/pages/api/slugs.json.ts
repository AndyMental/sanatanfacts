import type { APIRoute } from 'astro';
import { facts, terms } from '../../lib/data';
export const GET: APIRoute = async () => {
  const T = await terms();
  return Response.json([
    ...(await facts()).map((f) => `facts/${f.id}`),
    ...T.map((t) => `dictionary/${t.id}`),
    // aliases → same slug, so "#krishna" or "#kṛṣṇa" both resolve
    ...T.flatMap((t) => t.data.aliases.map((a) => `alias:${a.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, '-')}=${t.id}`)),
  ]);
};
