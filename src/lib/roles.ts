/**
 * Community roles — the shared contract for nominations, review, the volunteer desk and help-needed pages.
 * Every session building on roles imports from here; change this file deliberately.
 *
 * Model (agreed with Andy, 2026-12-02)
 * - Anyone signed in (Google or an emailed code) can contribute, nominate themselves, and ask for their data to be deleted.
 * - Reviewer: signs off submissions (approve / partly / not accepted), alone or in the weekly review session.
 *   A submission is decided when 3 reviewers agree, or when the super admin overrides.
 * - Moderator (the old "coordinator" is the same role): runs the weekly review sessions, sees the whole queue,
 *   hides spam and abuse, and watches the 3 sign-offs. New posts stay hidden from the public until decided.
 * - Marketeer: registers ideas (to the admins' queue), uses the promo kit, reports what they promoted with proof.
 * - Administrator (staff, never nominated; stored as PLATFORM_ADMIN): handles nominations and direct invites,
 *   grants any volunteer role, sees the marketing ideas and proofs.
 * - Data steward (staff, granted by the super admin only): may purge people and handle deletion requests.
 * - Super admin: emails in ADMIN_EMAILS. Everything, plus private contact details, block, purge, overrides,
 *   appointing administrators and data stewards.
 *
 * Redis keys (Upstash, via `redis()` in ./store)
 *   nom:{id} / noms:pending / noms:all / noms:by:{c}   nominations
 *   invite:{sha256(email)}   JSON Invite (direct invite by an administrator; claimed at first sign-in)
 *   profile:{c}              JSON Profile (public fields only)
 *   email:{c}                STRING private email (super admin reads only)
 *   roles:{c} / role:{role}  granted roles (volunteer + staff), both directions
 *   blocked                  SET contributor ids that may not sign in or contribute
 *   delreq:{c} / delreqs     deletion requests (JSON / ZSET by time)
 *   idea:{id} / ideas        marketeer ideas;  proof:{id} / proofs  promotion reports;  kit:{id} / kit  promo kit
 *   apply:queue              ZSET decided submissions waiting to be applied to the content (pull request)
 *   event:{id} / events      review sessions (drives)
 *   audit                    LIST JSON AuditEntry, newest first
 */
export const ROLES = ['reviewer', 'moderator', 'marketeer'] as const;
export type Role = (typeof ROLES)[number];

/** Staff roles: never on nomination forms or public pages. Granted by the super admin only. */
export const PLATFORM_ADMIN = 'platform-admin' as const;
export const DATA_STEWARD = 'data-steward' as const;
export const STAFF = [PLATFORM_ADMIN, DATA_STEWARD] as const;
export type StaffRole = (typeof STAFF)[number];
export type AnyRole = Role | StaffRole;
/** Signed-off approvals needed to decide a submission (the super admin can override). */
export const SIGNOFFS_NEEDED = 3;

/**
 * Permission rules for the volunteer desk (pure; unit-tested in roles.test.ts).
 * Returns null when the person may not open the desk at all.
 */
export function permissions(isSuperAdmin: boolean, held: readonly string[]) {
  const has = (r: string) => held.includes(r);
  const isPlatformAdmin = has(PLATFORM_ADMIN);
  const isSteward = has(DATA_STEWARD);
  const isModerator = has('moderator') || has('coordinator'); // coordinator merged into moderator
  const isReviewer = has('reviewer');
  const isMarketeer = has('marketeer');
  const roles = ROLES.filter((r) => r === 'moderator' ? isModerator : has(r));
  if (!isSuperAdmin && !isPlatformAdmin && !isSteward && !isModerator && !isReviewer && !isMarketeer) return null;
  return {
    roles, isAdmin: isSuperAdmin, isPlatformAdmin, isSteward, isModerator, isReviewer, isMarketeer,
    /** run review sessions, see the whole queue, hide posts, assign to sessions, reports */
    canManage: isSuperAdmin || isPlatformAdmin || isModerator,
    /** review: see the queue and sign off */
    canReview: isSuperAdmin || isReviewer || isModerator || isPlatformAdmin,
    canSignOff: isReviewer,
    /** decide a submission alone, without 3 sign-offs */
    canOverride: isSuperAdmin,
    /** nominations and direct invites; grant any volunteer role */
    canNominate: isSuperAdmin || isPlatformAdmin,
    /** promo kit, own ideas and proofs */
    canMarket: isSuperAdmin || isPlatformAdmin || isMarketeer,
    /** see everyone's ideas and proofs, edit the kit */
    canRunMarketing: isSuperAdmin || isPlatformAdmin,
    /** purge people, handle deletion requests */
    canPurge: isSuperAdmin || isSteward,
    canBlock: isSuperAdmin,
    /** appoint/remove administrators and data stewards, revoke roles */
    canAppoint: isSuperAdmin,
    /** see nominees' private email and phone */
    canSeePrivate: isSuperAdmin,
  };
}
export type Permissions = NonNullable<ReturnType<typeof permissions>>;

export const ROLE_INFO: Record<Role, { label: string; short: string; does: string[]; needs: string[] }> = {
  reviewer: {
    label: 'Reviewer', short: 'Check submissions against the texts, on your own time or in the weekly review session.',
    does: ['Check corrections against the cited book, chapter and verse', 'Sign off each item: approve, partly approve or not accepted, with a reason', 'Join the weekly review session (Zoom) run by a moderator; 3 sign-offs decide an item'],
    needs: ['Reads at least one source language or a reliable translation', 'Can cite book, chapter and verse', 'About 2 hours a month'],
  },
  moderator: {
    label: 'Moderator', short: 'Run the weekly review session, keep discussions clean, and see each item through to 3 sign-offs.',
    does: ['Run the weekly review session (Zoom) where reviewers go through the queue together', 'Watch that every item gets 3 reviewer sign-offs before it is decided', 'Hide spam and abuse; keep the tone neutral: clarify claims, never judge people'],
    needs: ['Calm, fair temperament', 'Comfortable running a Zoom call', 'About 2 hours a week'],
  },
  marketeer: {
    label: 'Marketeer', short: 'Spread the word with the ready-made promo kit, suggest ideas, and report what you shared.',
    does: ['Share ready-made reels, messages and images from the promo kit', 'Suggest outreach ideas (with screenshots) to the team', 'Report where you shared, with a screenshot as proof'],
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

/** One reviewer's sign-off on a submission. */
export type Vote = 'approve' | 'partial' | 'reject';
export type Signoff = { v: Vote; note: string; at: string; drive?: string };

/** Direct invite by an administrator; the roles are granted when that email first signs in. */
export type Invite = { roles: Role[]; by: string; at: string; note?: string };

export type DeletionRequest = { contributor: string; name: string; at: string; reason?: string; status: 'open' | 'done' | 'declined'; note?: string; by?: string; decidedAt?: string };

/** Uploaded file kept in the private Blob store; served through /api/admin/file. */
export type FileRef = { path: string; name: string; type: string; size: number };
export type IdeaStatus = 'new' | 'planned' | 'done' | 'declined';
export type Idea = { id: string; contributor: string; name: string; text: string; files: FileRef[]; at: string; status: IdeaStatus; note?: string; by?: string };
export type Proof = { id: string; contributor: string; name: string; where: string; url?: string; text: string; kit?: string; files: FileRef[]; at: string };
export type KitKind = 'reel' | 'image' | 'message' | 'other';
export type KitItem = { id: string; title: string; kind: KitKind; text: string; files: FileRef[]; at: string; by: string };

/** Points per decided submission (partial = half, rounded down; not accepted = 0). Shown on /contributors. */
export const POINTS: Record<string, number> = { 'new-fact': 25, correction: 15, 'new-term': 10, source: 8, insight: 8, sighting: 5, endorse: 2 };
export const pointsFor = (kind: string, status: string) => {
  const p = POINTS[kind] ?? 5;
  return status === 'accepted' ? p : status === 'partial' ? Math.floor(p / 2) : 0;
};

/** The outcome once enough reviewers agree, else null. Pure; unit-tested. */
export function tally(signoffs: Record<string, Signoff> | undefined, needed = SIGNOFFS_NEEDED): 'accepted' | 'partial' | 'rejected' | null {
  const vs = Object.values(signoffs ?? {});
  const n = (v: Vote) => vs.filter((x) => x.v === v).length;
  if (n('reject') >= needed) return 'rejected';
  if (n('approve') >= needed) return 'accepted';
  // approve + partial together reach the bar, with at least one partial → partly accepted
  if (n('partial') > 0 && n('approve') + n('partial') >= needed) return 'partial';
  return null;
}
