/**
 * Sign-in for the whole site: Better Auth with Google as the only provider.
 * Users, accounts and sessions live in Neon Postgres (DATABASE_URL). Content, profiles,
 * roles and nominations stay in Upstash Redis, keyed by the same `contributor` id as before.
 *
 * Identity continuity: before Better Auth, a person's id was contributorId('g', Google `sub`).
 * Better Auth stores that same `sub` as the Google account's `accountId`, so we derive the
 * identical id from it and keep it on the user row (`contributor`). Old submissions, profiles,
 * nominations and roles therefore still belong to the same people.
 */
import { betterAuth } from 'better-auth';
import { oauthPopup } from 'better-auth/plugins';
import { Pool } from 'pg';
import { contributorId } from './store';
import type { Who } from './auth';

const env = (k: string): string | undefined => process.env[k] ?? (import.meta.env as Record<string, string | undefined> | undefined)?.[k];

/** Public URL of this deployment. Previews use the stable branch URL (registered with Google). */
function baseURL() {
  if (env('BETTER_AUTH_URL')) return env('BETTER_AUTH_URL');
  if (env('VERCEL_ENV') === 'preview' && env('VERCEL_BRANCH_URL')) return `https://${env('VERCEL_BRANCH_URL')}`;
  if (env('VERCEL_URL')) return `https://${env('VERCEL_URL')}`;
  return 'http://localhost:4321';
}

const trusted = [
  'https://sanatanfacts.online', 'https://www.sanatanfacts.online', 'http://localhost:4321',
  ...['VERCEL_URL', 'VERCEL_BRANCH_URL', 'VERCEL_PROJECT_PRODUCTION_URL'].map((k) => env(k)).filter(Boolean).map((h) => `https://${h}`),
];

let pool: Pool | null = null;
export const db = () => (pool ??= new Pool({ connectionString: env('DATABASE_URL'), max: 5 }));

export const authReady = () => !!env('DATABASE_URL') && !!env('BETTER_AUTH_SECRET');

const googleContributor = (sub: string) => contributorId('g', sub);

export const auth = betterAuth({
  appName: 'Sanatan Facts',
  baseURL: baseURL(),
  secret: env('BETTER_AUTH_SECRET'),
  trustedOrigins: [...new Set(trusted)],
  database: db(),
  emailAndPassword: { enabled: false },
  socialProviders: {
    google: {
      clientId: env('PUBLIC_GOOGLE_CLIENT_ID') ?? '',
      clientSecret: env('GOOGLE_CLIENT_SECRET') ?? '',
      prompt: 'select_account',
    },
  },
  user: {
    additionalFields: {
      // the Redis identity this person has always had; never sent to other users
      contributor: { type: 'string', required: false, input: false },
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
    cookieCache: { enabled: true, maxAge: 5 * 60 },
  },
  databaseHooks: {
    account: {
      create: {
        after: async (account) => {
          if (account.providerId !== 'google') return;
          await db().query('UPDATE "user" SET "contributor" = $1 WHERE "id" = $2', [googleContributor(account.accountId), account.userId]);
        },
      },
    },
  },
  plugins: [oauthPopup()],
});

/** Who is calling, from the Better Auth session cookie. Null when signed out or unverified. */
export async function whoFrom(request: Request): Promise<Who | null> {
  if (!authReady()) return null;
  const s = await auth.api.getSession({ headers: request.headers }).catch(() => null);
  const u = s?.user as { id: string; name: string; image?: string | null; email: string; emailVerified: boolean; contributor?: string | null } | undefined;
  if (!u || !u.emailVerified) return null;
  let contributor = u.contributor ?? '';
  if (!contributor) {
    // account rows created before the hook ran (or a missed update): derive and store it now
    const r = await db().query<{ accountId: string }>('SELECT "accountId" FROM "account" WHERE "userId" = $1 AND "providerId" = $2 LIMIT 1', [u.id, 'google']);
    const sub = r.rows[0]?.accountId;
    if (!sub) return null;
    contributor = googleContributor(sub);
    await db().query('UPDATE "user" SET "contributor" = $1 WHERE "id" = $2', [contributor, u.id]);
  }
  return { contributor, name: (u.name || 'Seeker').slice(0, 80), avatar: u.image ?? '', email: u.email?.toLowerCase() };
}
