/**
 * The role banner: one clear strip under the header that says who is signed in and what they can do.
 * Shared by the public pages (Base layout) and the volunteer desk. Pure; unit-tested in role-badge.test.ts.
 * Highest role wins for the colour; every role is listed in the text.
 */
export type RoleKey = 'super' | 'platform-admin' | 'data-steward' | 'moderator' | 'reviewer' | 'marketeer' | 'contributor';
export type Badge = { key: RoleKey; label: string; all: string[]; does: string; color: string };

const ORDER: { key: RoleKey; label: string; does: string; color: string }[] = [
  { key: 'super', label: 'Super admin', does: 'Everything: overrides, blocks, purges and staff', color: '#7a1f2b' },
  { key: 'platform-admin', label: 'Administrator', does: 'Handles nominations and grants roles', color: '#5b3a8c' },
  { key: 'data-steward', label: 'Data steward', does: 'Handles deletion requests and purges', color: '#1f6b6b' },
  { key: 'moderator', label: 'Moderator', does: 'Runs review sessions, handles reports and spam', color: '#b4520f' },
  { key: 'reviewer', label: 'Reviewer', does: 'Signs off submissions, oldest first', color: '#1f5fa8' },
  { key: 'marketeer', label: 'Marketeer', does: 'Shares the site and reports what was promoted', color: '#2e7d32' },
  { key: 'contributor', label: 'Contributor', does: 'Suggests corrections, sources and new entries', color: '#5f5a52' },
];

export function roleBadge(me: { superAdmin?: boolean; roles?: string[]; staff?: string[] }): Badge {
  const held = new Set<string>([...(me.roles ?? []), ...(me.staff ?? []), ...(me.superAdmin ? ['super'] : [])]);
  const mine = ORDER.filter((r) => held.has(r.key));
  const top = mine[0] ?? ORDER[ORDER.length - 1];
  return { key: top.key, label: top.label, all: (mine.length ? mine : [top]).map((r) => r.label), does: top.does, color: top.color };
}
