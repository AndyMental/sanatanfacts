# Security review (OWASP Top 10, 2021) — Sanatan Facts

Date: 2026-12-02 · Scope: the whole site on branch `feat/platform-admin`: public pages, `/api/*`, the volunteer desk (`/admin`, `/api/admin/*`), sign-in (Better Auth), file uploads (Vercel Blob, private), email (Resend), the nightly apply task and scheduled jobs.

Legend: ✅ in place · 🔧 fixed in this review · ⚠️ open (owner action or accepted risk)

## A01 Broken access control
- ✅ Every desk route goes through `guard()` (`src/lib/admin.ts`), which reads the caller from the session cookie and checks role permissions server-side (`permissions()` in `src/lib/roles.ts`, unit-tested). The page itself is a static shell; hiding buttons is never the control.
- ✅ Owner-only actions (`/api/my`: edit, withdraw, appeal; `/api/delete-request`) compare the post's `contributor` with the session's, never with anything in the request body.
- ✅ Reviewers cannot sign off their own posts, or the second look of a post they already decided. Only the super admin overrides. Block is super admin only; purge is the super admin or a data steward; the super admin can be neither blocked nor purged.
- ✅ Uploads are scoped to the uploader's own folder (`subs/{c}/…`, `appeals/{c}/…`); kit files to administrators only.
- 🔧 `/api/file` serves a picture only to those allowed to see its post: everyone once decided, signed-in people while waiting, and only the owner and review team when hidden, withdrawn or joined.
- 🔧 Purge removes everything a person left: posts, uploaded pictures and proof files, votes and reports on their posts, their submission list, email preferences, queued digests, moderator pod entry and newsletter subscription. Verified end to end on 2026-12-02 with six test accounts (only rate-limit counters, which expire, and the pseudonymous audit trail remain).
- ✅ Blocked people: sign-in refused (`session.create.before`), existing sessions ended, and every API that uses `whoFrom()` treats them as signed out. Email from blocked senders is dropped.

## A02 Cryptographic failures
- ✅ HTTPS only; 🔧 HSTS added (`vercel.json`). Session cookies are httpOnly, Secure, SameSite=Lax (Better Auth defaults).
- ✅ Email one-time codes are stored hashed and expire in 10 minutes, with 5 attempts and 3 sends per minute.
- ✅ Contributor ids are one-way hashes. Email addresses live only in Postgres (`user`) and `email:{c}` (super admin only). Newsletter addresses are keyed by hash; unsubscribe links are HMAC-signed.
- ✅ `GOOGLE_CLIENT_SECRET` rotated on 2026-12-02 (it had been shared during setup).

## A03 Injection
- ✅ Postgres queries are parameterised. Redis goes over the REST pipeline as JSON arrays, so there is no command-string building.
- ✅ All input is validated with Zod (types, lengths, regexes, enums).
- 🔧 Links people add must be `http(s)://`. `z.string().url()` alone accepted `javascript:` links, which would have run code when a reviewer clicked them.
- ✅ Every client-side render escapes user text (`esc()`); email HTML is escaped as well.
- ⚠️ Prompt injection. Submission text reaches the nightly apply agent. `agent/VALIDATOR.md` treats it as untrusted, and the agent only edits `src/content` and `src/data` through a pull request that a person merges. **Accepted risk (owner decision, 2026-12-02):** the scheduled task keeps the account's claude.ai connectors (Gmail, Drive, Notion, …). It needs none of them; check its runs from time to time.

## A04 Insecure design
- ✅ Nothing is published without people. Three reviewer sign-offs (or the super admin) decide an item, and a person merges the content pull request.
- ✅ First in, first out: reviewers sign off only the oldest open items, outside review sessions, so no one can cherry-pick. One sign-off per person per item. Duplicates need one confirmation and are logged.
- ✅ Abuse limits:
  - Redis rate limits on submit (15/h), votes (300/h), reports (20/h), uploads (30/h), `/api/my` (200/h), newsletter (5/h per IP, 3/day per address).
  - Better Auth has its own limits.
  - Honeypot fields on public forms.
- ✅ Three reports from different people hide a post until a moderator decides.
- ✅ Newsletter sign-up is double opt-in, so nobody can subscribe someone else.

## A05 Security misconfiguration
- 🔧 Security headers on every response (`vercel.json`): HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP, and `X-Frame-Options: DENY` on everything except `/embed`.
- 🔧 Files are served with `nosniff`, a sandboxing CSP and `Content-Disposition`. Only JPEG, PNG, WebP, GIF and PDF are accepted; SVG and HTML are refused, so an upload cannot carry scripts. Size is capped at 10 MB.
- ✅ The dev-only login (`ADMIN_DEV_LOGIN`) works only under `astro dev`.
- ⚠️ A full Content-Security-Policy for pages is not set yet. Inline scripts (theme, analytics) would need nonces or hashes; do this once the build settles.

## A06 Vulnerable and outdated components
- `npm audit` (production): our own `zod` is 4.6.7, which is fixed. The remaining "high" findings sit in tooling that `@vercel/blob` and `@astrojs/vercel` pull in: `@vercel/cli-config`, `@vercel/oidc`, `path-to-regexp`, `tar`, and a nested `zod`. The fixes npm offers are downgrades. ⚠️ Re-check when those packages release fixes.
- ✅ Vercel CLI upgraded to 68.2.0 (2026-12-02).

## A07 Identification and authentication failures
- ✅ Better Auth sessions last 30 days and roll daily. Sign-in is Google or an emailed code, with no passwords stored.
- ✅ Google account linking only between verified addresses. The contributor id is fixed at first sign-in and never changes.
- ✅ Sign-out clears the session server-side.
- 🔧 Fixed a bug where the desk's Sign out button passed the click event as the redirect address.

## A08 Software and data integrity failures
- ✅ Webhooks are verified: Resend through Svix signatures; WhatsApp through its signature or verify token.
- ✅ The apply bot's write calls need `x-apply-key` (constant-time compare). Scheduled jobs need `CRON_SECRET`. Content changes arrive only as pull requests.
- ✅ Uploads use short-lived client tokens issued per path after the server checks permissions.

## A09 Security logging and monitoring failures
- 🔧 Every action is logged to `audit`, which keeps 20,000 entries and shows the pseudonymous id only, never an email:
  - sign-ins (and blocked attempts), submissions, edits, withdrawals, appeals;
  - sign-offs, decisions, duplicates, hides, reports and their outcomes;
  - role changes, blocks, purges, deletion requests, preference changes;
  - scheduled jobs and the apply bot.
  Votes go to a separate `audit:votes` list (20,000 entries).
- 🔧 Every submission keeps its own step-by-step history (who, what, when, why), shown in the desk and, for the contributor, on My profile.
- ✅ The daily and weekly jobs email the super admin about escalated items, ageing items, the moderator shortfall, open reports and deletion requests.

## A10 Server-side request forgery
- ✅ The server fetches only fixed hosts (Upstash, Resend, Vercel Blob, Neon) and the site's own `/api/slugs.json`. It never fetches a user-supplied URL; links in submissions are stored and shown, not fetched.

## Cross-site request forgery
- 🔧 `src/middleware.ts` refuses any state-changing `/api/*` request whose `Origin` is another site. Better Auth checks its own routes against `trustedOrigins`. Server-to-server callers (webhooks, cron, apply bot, one-click unsubscribe) carry their own signatures or keys.

## End-to-end test (2026-12-02, production)
Six test accounts (submitter, voter, three reviewers, moderator) went through every flow: submit with picture, edit, withdraw,
duplicate detection, votes, reports and auto-hide at three reports, FIFO sign-offs to accepted and not accepted, moderator report
handling and duplicate join, appeal with proof, role limits, ownership checks, picture visibility, and purge. All passed; the purge
gaps found were fixed.

## Owner actions
1. Later: a page Content-Security-Policy with nonces.
