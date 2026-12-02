import { createRemoteJWKSet, jwtVerify } from 'jose';
import { contributorId } from './store';

const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
export const googleClientId = () => process.env.PUBLIC_GOOGLE_CLIENT_ID ?? import.meta.env.PUBLIC_GOOGLE_CLIENT_ID;

export type Who = { contributor: string; name: string; avatar: string; /** private: never store publicly or return to other users */ email?: string };

/** Verify a Google Identity Services ID token. Returns a public identity or null. */
export async function verifyGoogle(credential: unknown): Promise<Who | null> {
  const aud = googleClientId();
  if (!aud || typeof credential !== 'string' || credential.length > 4096) return null;
  try {
    const { payload } = await jwtVerify(credential, GOOGLE_JWKS, { audience: aud, issuer: ['https://accounts.google.com', 'accounts.google.com'] });
    const p = payload as { sub: string; name?: string; picture?: string; email?: string; email_verified?: boolean };
    if (!p.email_verified) return null;
    return { contributor: contributorId('g', p.sub), name: (p.name ?? 'Seeker').slice(0, 80), avatar: p.picture ?? '', email: p.email?.toLowerCase() };
  } catch { return null; }
}

/** Known entry slugs (facts/* and dictionary/*), loaded once per instance from the static index. */
let slugCache: Promise<Set<string>> | null = null;
export function knownSlugs(origin: string) {
  return (slugCache ??= fetch(new URL('/api/slugs.json', origin)).then((r) => r.json()).then((a: string[]) => new Set(a)).catch(() => { slugCache = null; return new Set<string>(); }));
}
