/**
 * Serve a file people attached, to those allowed to see it.
 *  subs/…     the post's pictures: everyone once the post is decided; signed-in people while it waits for review;
 *             only the owner and the review team when the post is hidden, withdrawn or joined as a duplicate.
 *  appeals/…  proof for a second look: the owner and the review team.
 * Files are sent with nosniff and a sandboxing Content-Security-Policy so nothing in them can run on this site.
 */
import type { APIRoute } from 'astro';
import { get } from '@vercel/blob';
import { whoFrom } from '../../lib/auth';
import { redis, storeReady, type Submission } from '../../lib/store';
import { access } from '../../lib/admin';
import { PATH_RE } from '../../lib/files';
export const prerender = false;

const deny = (status: number) => new Response(status === 404 ? 'Not found' : 'Not allowed', { status, headers: { 'cache-control': 'no-store' } });

export const GET: APIRoute = async ({ request, url }) => {
  const p = url.searchParams.get('p') ?? '';
  if (!storeReady() || !PATH_RE.test(p) || p.includes('..') || !/^(subs|appeals)\//.test(p)) return deny(404);
  const [area, owner] = p.split('/');
  const [subId] = await redis<string | null>(['GET', `filesub:${p}`]);
  const [raw] = subId ? await redis<string | null>(['GET', `sub:${subId}`]) : [null];
  const s = raw ? (JSON.parse(raw) as Submission) : null;
  if (!s) return deny(404);
  const open = area === 'subs' && !s.hidden && ['accepted', 'partial', 'rejected'].includes(s.status);
  let publicOk = open;
  if (!publicOk) {
    const who = await whoFrom(request);
    if (!who) return deny(401);
    const team = who.contributor === owner ? null : await access(request).catch(() => null);
    const isTeam = !!team && (team.canReview || team.canManage);
    const ok = who.contributor === owner || isTeam || (area === 'subs' && s.status === 'pending' && !s.hidden);
    if (!ok) return deny(403);
  }
  const r = await get(p, { access: 'private' }).catch(() => null);
  if (!r || r.statusCode !== 200 || !r.stream) return deny(404);
  const type = r.blob.contentType ?? 'application/octet-stream';
  const image = /^image\/(jpeg|png|webp|gif)$/.test(type);
  return new Response(r.stream, { headers: {
    'content-type': image || type === 'application/pdf' ? type : 'application/octet-stream',
    'content-disposition': `${image ? 'inline' : 'attachment'}; filename="${(p.split('/').pop() ?? 'file').replace(/[^A-Za-z0-9_.-]/g, '')}"`,
    'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    'cache-control': publicOk ? 'public, max-age=3600' : 'private, max-age=300',
  } });
};
