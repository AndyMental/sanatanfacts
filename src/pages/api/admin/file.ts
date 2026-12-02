/** Serve a private Blob file to people allowed to see it: kit files to marketeers; ideas/proofs to their owner and administrators. */
import type { APIRoute } from 'astro';
import { get } from '@vercel/blob';
import { access, json } from '../../../lib/admin';
export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  const p = url.searchParams.get('p') ?? '';
  if (!/^(kit|ideas|proofs)\/[A-Za-z0-9_./ -]{1,300}$/.test(p) || p.includes('..')) return json(400, { error: 'bad path' });
  const a = await access(request).catch(() => null);
  if (!a?.canMarket) return json(403, { error: 'Not allowed.' });
  const [area, owner] = p.split('/');
  if (area !== 'kit' && owner !== a.who.contributor && !a.canRunMarketing) return json(403, { error: 'Not allowed.' });
  const r = await get(p, { access: 'private' }).catch(() => null);
  if (!r || r.statusCode !== 200 || !r.stream) return json(404, { error: 'Not found' });
  const name = p.split('/').pop() ?? 'file';
  return new Response(r.stream, { headers: {
    'content-type': r.blob.contentType ?? 'application/octet-stream', 'cache-control': 'private, max-age=300',
    'content-disposition': `${url.searchParams.has('dl') ? 'attachment' : 'inline'}; filename="${name.replace(/"/g, '')}"`,
  } });
};
