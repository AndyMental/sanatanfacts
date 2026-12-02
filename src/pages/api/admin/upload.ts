/**
 * Client-upload tokens for the private Blob store (marketeer screenshots, reels, promo kit files).
 * Paths: ideas/{contributor}/…, proofs/{contributor}/… (own files), kit/… (administrators only).
 */
import type { APIRoute } from 'astro';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { access, json } from '../../../lib/admin';
export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const body = (await request.clone().json().catch(() => null)) as HandleUploadBody | null;
  if (!body) return json(400, { error: 'bad request' });
  const a = await access(request).catch(() => null);
  if (!a?.canMarket) return json(403, { error: 'Marketeers and administrators only.' });
  try {
    const out = await handleUpload({
      request, body,
      onBeforeGenerateToken: async (pathname) => {
        const [area, owner] = pathname.split('/');
        const ok = area === 'kit' ? a.canRunMarketing : (area === 'ideas' || area === 'proofs') && owner === a.who.contributor;
        if (!ok) throw new Error('Not allowed to upload there.');
        return {
          allowedContentTypes: ['image/*', 'video/*', 'application/pdf', 'text/plain'],
          maximumSizeInBytes: 200 * 1024 * 1024, addRandomSuffix: true,
        };
      },
    });
    return json(200, out);
  } catch (e) {
    return json(400, { error: (e as Error).message });
  }
};
