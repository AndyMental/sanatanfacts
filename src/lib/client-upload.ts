// Browser-side upload of people's own pictures / proof to the private Blob store (via /api/upload).
export type Uploaded = { path: string; name: string; type: string; size: number };

const safe = (n: string) => n.normalize('NFD').replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(-80) || 'file';

/** Upload the files chosen in `input` to `{area}/{contributor}/…`. Throws a friendly error. */
export async function uploadMine(files: File[], area: 'subs' | 'appeals', contributor: string): Promise<Uploaded[]> {
  if (!files.length) return [];
  if (files.length > 6) throw new Error('Please choose up to 6 files.');
  const allowed = area === 'subs' ? /^image\/(jpeg|png|webp|gif)$/ : /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/;
  for (const f of files) {
    if (!allowed.test(f.type)) throw new Error(area === 'subs' ? 'Please choose photos (JPG, PNG, WebP or GIF).' : 'Please choose photos or a PDF.');
    if (f.size > 10 * 1024 * 1024) throw new Error(`${f.name} is larger than 10 MB.`);
  }
  if (!contributor) {
    const r = await fetch('/api/me', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }).then((x) => x.json()).catch(() => null);
    contributor = r?.profile?.contributor ?? '';
    if (!contributor) throw new Error('Please sign in again, then attach the pictures.');
  }
  const { upload } = await import('@vercel/blob/client');
  const out: Uploaded[] = [];
  for (const f of files) {
    const b = await upload(`${area}/${contributor}/${safe(f.name)}`, f, { access: 'private', handleUploadUrl: '/api/upload', contentType: f.type });
    out.push({ path: b.pathname, name: f.name.slice(0, 200), type: f.type, size: f.size });
  }
  return out;
}
