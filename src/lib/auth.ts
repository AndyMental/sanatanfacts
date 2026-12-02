export const googleClientId = () => process.env.PUBLIC_GOOGLE_CLIENT_ID ?? import.meta.env.PUBLIC_GOOGLE_CLIENT_ID;

export type Who = { contributor: string; name: string; avatar: string; /** private: never store publicly or return to other users */ email?: string };

/** The signed-in caller (Better Auth session cookie), or null. See ./better-auth. */
export { whoFrom } from './better-auth';

/** Known entry slugs (facts/* and dictionary/*), loaded once per instance from the static index. */
let slugCache: Promise<Set<string>> | null = null;
export function knownSlugs(origin: string) {
  return (slugCache ??= fetch(new URL('/api/slugs.json', origin)).then((r) => r.json()).then((a: string[]) => new Set(a)).catch(() => { slugCache = null; return new Set<string>(); }));
}
