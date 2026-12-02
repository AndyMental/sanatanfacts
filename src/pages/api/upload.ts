/**
 * Upload tokens for people's own files: pictures on a submission (subs/{c}/…) and proof for an appeal (appeals/{c}/…).
 * Signed-in, not blocked, own folder only, pictures (and PDF for proof), 10 MB each, 30 per hour.
 */
import type { APIRoute } from 'astro';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { whoFrom } from '../../lib/auth';
import { rateLimited, storeReady } from '../../lib/store';
import { USER_AREAS, USER_TYPES, USER_MAX_BYTES, PATH_RE, type UserArea } from '../../lib/files';
export const prerender = false;
const json = (status: number, data: unknown) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (!storeReady()) return json(503, { error: 'Uploads are not configured yet.' });
  const body = (await request.clone().json().catch(() => null)) as HandleUploadBody | null;
  if (!body || body.type !== 'blob.generate-client-token') return json(400, { error: 'bad request' });
  const who = await whoFrom(request);
  if (!who) return json(401, { error: 'Please sign in again.' });
  if (await rateLimited(`${who.contributor}:upload`, 30)) return json(429, { error: 'Too many uploads this hour. Please try later.' });
  try {
    const out = await handleUpload({
      request, body,
      onBeforeGenerateToken: async (pathname) => {
        const [area, owner] = pathname.split('/');
        if (!USER_AREAS.includes(area as UserArea) || owner !== who.contributor || !PATH_RE.test(pathname)) throw new Error('Not allowed to upload there.');
        return { allowedContentTypes: USER_TYPES[area as UserArea], maximumSizeInBytes: USER_MAX_BYTES, addRandomSuffix: true };
      },
    });
    return json(200, out);
  } catch (e) {
    return json(400, { error: (e as Error).message });
  }
};
