/**
 * Community roles — the shared contract for nominations, validation, the admin dashboard and help-needed pages.
 * Every session building on roles imports from here; change this file deliberately.
 *
 * Model
 * - Anyone signed in with Google can NOMINATE themselves for one or more roles.
 * - Super admin: emails in ADMIN_EMAILS (env, comma-separated, checked server-side). Everything, incl. private contact details.
 * - Platform admin: staff role (PLATFORM_ADMIN), never nominated. Granted/revoked by the super admin only.
 *   Can do everything a coordinator can, and also grant the coordinator role. Does not see private email/phone.
 * - Coordinators VALIDATE nominations for reviewer, moderator and marketeer.
 * - Reviews are NOT daily: they happen in bootcamps and discussion drives (Zoom calls) run by coordinators,
 *   where reviewers decide queued submissions together. Decisions are still recorded per submission.
 *
 * Redis keys (Upstash, via `redis()` in ./store)
 *   nom:{id}                 JSON Nomination
 *   noms:pending             ZSET  id → submitted epoch ms   (open queue)
 *   noms:all                 ZSET  id → submitted epoch ms
 *   noms:by:{contributor}    SET   nomination ids for that person
 *   profile:{contributor}    JSON  Profile (public fields only; email kept separately below)
 *   email:{contributor}      STRING private email (admin-only reads)
 *   roles:{contributor}      SET   granted Role values (plus PLATFORM_ADMIN for staff)
 *   role:{role}              SET   contributor ids holding that role (also role:platform-admin)
 *   event:{id}               JSON  Drive (bootcamp / discussion drive)
 *   events                   ZSET  id → start epoch ms
 *   audit                    LIST  JSON AuditEntry, newest first (LPUSH, LTRIM 0 4999)
 */
export const ROLES = ['reviewer', 'moderator', 'coordinator', 'marketeer'] as const;
export type Role = (typeof ROLES)[number];

/** Staff role: not a volunteer role, never on nomination forms or public pages. */
export const PLATFORM_ADMIN = 'platform-admin' as const;
export type StaffRole = typeof PLATFORM_ADMIN;
export type AnyRole = Role | StaffRole;

/**
 * Permission rules for the volunteer desk (pure; unit-tested in roles.test.ts).
 * Returns null when the person may not open the desk at all.
 */
export function permissions(isSuperAdmin: boolean, held: readonly string[]) {
  const roles = held.filter((x): x is Role => (ROLES as readonly string[]).includes(x));
  const isPlatformAdmin = held.includes(PLATFORM_ADMIN);
  const isCoordinator = roles.includes('coordinator');
  const isReviewer = roles.includes('reviewer');
  if (!isSuperAdmin && !isPlatformAdmin && !isCoordinator && !isReviewer) return null;
  return {
    roles, isAdmin: isSuperAdmin, isPlatformAdmin, isCoordinator, isReviewer,
    /** run drives, decide any submission, validate nominations */
    canManage: isSuperAdmin || isPlatformAdmin || isCoordinator,
    /** grant the coordinator role when approving a nomination */
    canGrantCoordinator: isSuperAdmin || isPlatformAdmin,
    /** see nominees' private email and phone; appoint/revoke platform admins; revoke roles */
    canSeePrivate: isSuperAdmin,
  };
}

export const ROLE_INFO: Record<Role, { label: string; short: string; does: string[]; needs: string[] }> = {
  reviewer: {
    label: 'Reviewer', short: 'Check submissions against the texts in bootcamps and discussion drives.',
    does: ['Join review bootcamps and discussion drives (Zoom)', 'Check corrections against the cited book, chapter and verse', 'Record a decision with a reason'],
    needs: ['Reads at least one source language or a reliable translation', 'Can cite book, chapter and verse', 'About 2 hours a month'],
  },
  moderator: {
    label: 'Moderator', short: 'Keep discussions respectful, neutral and on-topic.',
    does: ['Watch new discussion posts', 'Hide spam and abuse, flag disputes for reviewers', 'Keep the tone neutral: clarify claims, never judge people'],
    needs: ['Calm, fair temperament', 'A few minutes most weeks'],
  },
  coordinator: {
    label: 'Coordinator', short: 'Plan bootcamps and drives, assign queues, validate new volunteers.',
    does: ['Schedule bootcamps and discussion drives', 'Assign queued submissions to sessions', 'Validate nominations for reviewer, moderator and marketeer'],
    needs: ['Organised, reliable on dates', 'Comfortable running a Zoom call'],
  },
  marketeer: {
    label: 'Marketeer', short: 'Spread the word: share entries, run drives on social media and WhatsApp.',
    does: ['Share entries and clarifications where misquotes spread', 'Invite families, satsangs and study groups', 'Help plan outreach drives'],
    needs: ['Active on WhatsApp, YouTube, Instagram, X or LinkedIn', 'Writes simply and kindly'],
  },
};

export type NominationStatus = 'pending' | 'approved' | 'rejected' | 'needs-info';
export type Nomination = {
  id: string; v: 1; contributor: string; name: string; avatar: string;
  roles: Role[];                 // roles asked for
  statement: string;             // why / background, ≤ 2000 chars
  languages: string[];           // e.g. ['Sanskrit', 'Hindi', 'Tamil']
  links: string[];               // optional profile/work links
  availability: string;          // free text, ≤ 200 chars
  phone?: string;                // optional, private (WhatsApp for drives) — admin-only
  submitted: string;             // ISO
  status: NominationStatus;
  granted?: Role[];              // roles actually granted (subset of roles)
  decidedBy?: string; decidedAt?: string; note?: string; // note is shown to the nominee
};

export type Profile = {
  contributor: string; name: string; avatar: string;
  bio?: string; languages?: string[]; roles: Role[]; joined: string; // ISO
};

export type DriveKind = 'bootcamp' | 'discussion-drive';
export type Drive = {
  id: string; kind: DriveKind; title: string; start: string; durationMin: number;
  zoomUrl?: string;              // admin/participant-only, never public
  coordinator: string;           // contributor id
  reviewers: string[];           // contributor ids invited
  targets: string[];             // submission ids or entry slugs to cover
  status: 'planned' | 'done' | 'cancelled'; notes?: string;
};

export type AuditEntry = { ts: string; actor: string; action: string; subject: string; note?: string };

/** Admin check: email in ADMIN_EMAILS (server-side only). */
export const isAdminEmail = (email?: string) =>
  !!email && (process.env.ADMIN_EMAILS ?? '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean).includes(email.toLowerCase());
