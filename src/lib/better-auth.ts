/**
 * Sign-in for the whole site: Better Auth with two ways in, both passwordless:
 *   - Google (popup, redirect fallback)
 *   - a 6-digit code sent to any email address (emailOTP plugin, sent through Resend)
 * Users, accounts and sessions live in Neon Postgres (DATABASE_URL). Content, profiles,
 * roles and nominations stay in Upstash Redis, keyed by the same `contributor` id as before.
 *
 * Identity continuity: before Better Auth, a person's id was contributorId('g', Google `sub`).
 * Better Auth stores that same `sub` as the Google account's `accountId`, so we derive the
 * identical id from it and keep it on the user row (`contributor`). Old submissions, profiles,
 * nominations and roles therefore still belong to the same people.
 * Email-only people get contributorId('e', email): the same id emailed submissions already use.
 * A contributor id is written once and never changed, so linking Google later keeps the person's id.
 */
import { betterAuth } from 'better-auth';
import { oauthPopup, emailOTP } from 'better-auth/plugins';
import { Resend } from 'resend';
import { Pool } from 'pg';
import { contributorId, redis, storeReady, weekKey } from './store';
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
const emailContributor = (email: string) => contributorId('e', email);

/** Senior-friendly sign-in code email. */
async function sendCode(email: string, otp: string) {
  const key = env('RESEND_API_KEY');
  if (!key) throw new Error('Email sign-in is not configured (RESEND_API_KEY).');
  const { error } = await new Resend(key).emails.send({
    from: 'Sanatan Facts <signin@sanatanfacts.online>', to: [email],
    subject: `Your Sanatan Facts sign-in code: ${otp}`,
    text: `Namaste,\n\nYour sign-in code for Sanatan Facts is:\n\n    ${otp}\n\nType it on the page where you asked for it. It works for 10 minutes.\n\nIf you did not ask for this, you can ignore this email. No one can sign in without the code.\n\nSanatan Facts`,
    html: `<div style="font-family:system-ui,sans-serif;font-size:18px;line-height:1.5;color:#222"><p>Namaste,</p><p>Your sign-in code for Sanatan Facts is:</p><p style="font-size:34px;font-weight:700;letter-spacing:.3em;margin:.4em 0">${otp}</p><p>Type it on the page where you asked for it. It works for 10 minutes.</p><p style="color:#555;font-size:15px">If you did not ask for this, you can ignore this email. No one can sign in without the code.</p><p>Sanatan Facts</p></div>`,
  });
  if (error) throw new Error(`Could not send the code: ${error.message}`);
}

export const auth = betterAuth({
  appName: 'Sanatan Facts',
  baseURL: baseURL(),
  secret: env('BETTER_AUTH_SECRET'),
  trustedOrigins: [...new Set(trusted)],
  database: db(),
  emailAndPassword: { enabled: false },
  account: { accountLinking: { enabled: true, trustedProviders: ['google'] } },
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
    session: {
      create: {
        // blocked people (super admin's block list, by contributor id) cannot sign in
        before: async (session) => {
          if (!storeReady()) return;
          const r = await db().query<{ contributor: string | null; email: string }>('SELECT "contributor", "email" FROM "user" WHERE "id" = $1', [session.userId]);
          const u = r.rows[0];
          const c = u?.contributor || (u?.email ? emailContributor(u.email) : '');
          if (!c) return;
          const [b] = await redis<number>(['SISMEMBER', 'blocked', c]);
          if (b === 1) {
            await redis(['LPUSH', 'audit', JSON.stringify({ ts: new Date().toISOString(), actor: c, action: 'signin.blocked', subject: `person:${c}` })]).catch(() => {});
            return false;
          }
        },
        // every sign-in is recorded (pseudonymous id only, never the email)
        after: async (session) => {
          if (!storeReady()) return;
          const r = await db().query<{ contributor: string | null }>('SELECT "contributor" FROM "user" WHERE "id" = $1', [session.userId]).catch(() => null);
          const c = r?.rows[0]?.contributor ?? `user:${session.userId.slice(0, 8)}`;
          await redis(['LPUSH', 'audit', JSON.stringify({ ts: new Date().toISOString(), actor: c, action: 'signin', subject: `person:${c}` })], ['LTRIM', 'audit', 0, 19999]).catch(() => {});
        },
      },
    },
    user: {
      create: {
        after: async () => { if (storeReady()) await redis(['HINCRBY', `stats:${weekKey()}`, 'signups', 1]).catch(() => {}); },
      },
    },
    account: {
      create: {
        after: async (account) => {
          if (account.providerId !== 'google') return;
          // only if not already set: an email-first person keeps their id when they later link Google
          await db().query('UPDATE "user" SET "contributor" = $1 WHERE "id" = $2 AND "contributor" IS NULL', [googleContributor(account.accountId), account.userId]);
        },
      },
    },
  },
  plugins: [
    oauthPopup(),
    emailOTP({
      otpLength: 6, expiresIn: 600, allowedAttempts: 5, storeOTP: 'hashed',
      rateLimit: { window: 60, max: 3 },
      sendVerificationOTP: async ({ email, otp, type }) => {
        if (type === 'sign-in') await sendCode(email, otp);
      },
    }),
  ],
});

/** Who is calling, from the Better Auth session cookie. Null when signed out or unverified. */
export async function whoFrom(request: Request): Promise<Who | null> {
  if (!authReady()) return null;
  const s = await auth.api.getSession({ headers: request.headers }).catch(() => null);
  const u = s?.user as { id: string; name: string; image?: string | null; email: string; emailVerified: boolean; contributor?: string | null } | undefined;
  if (!u || !u.emailVerified) return null;
  const contributor = u.contributor || (await ensureContributor(u.id, u.email));
  if (!contributor) return null;
  if (storeReady()) { const [b] = await redis<number>(['SISMEMBER', 'blocked', contributor]); if (b === 1) return null; }
  return { contributor, name: (u.name || 'Seeker').slice(0, 80), avatar: u.image ?? '', email: u.email?.toLowerCase() };
}

/**
 * The person's contributor id, set once and never changed. Google people keep their pre-Better-Auth id
 * (from the Google sub); email-only people get the id emailed submissions already use.
 */
export async function ensureContributor(userId: string, email: string): Promise<string> {
  const r = await db().query<{ contributor: string | null; accountId: string | null }>(
    `SELECT u."contributor", a."accountId" FROM "user" u LEFT JOIN "account" a ON a."userId" = u."id" AND a."providerId" = 'google' WHERE u."id" = $1 LIMIT 1`, [userId]);
  const row = r.rows[0];
  if (row?.contributor) return row.contributor;
  const want = row?.accountId ? googleContributor(row.accountId) : email ? emailContributor(email) : '';
  if (!want) return '';
  const w = await db().query<{ contributor: string }>('UPDATE "user" SET "contributor" = COALESCE("contributor", $1) WHERE "id" = $2 RETURNING "contributor"', [want, userId]);
  return w.rows[0]?.contributor ?? want;
}
