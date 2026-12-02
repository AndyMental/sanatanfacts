import { describe, expect, it } from 'vitest';
import { permissions, tally, pointsFor, PLATFORM_ADMIN, DATA_STEWARD, type Signoff } from './roles';
import { contributorId } from './store';

describe('volunteer desk permissions', () => {
  it('turns away people with no role', () => {
    expect(permissions(false, [])).toBeNull();
    expect(permissions(false, ['root', 'admin'])).toBeNull();
  });
  it('super admin: everything', () => {
    expect(permissions(true, [])).toMatchObject({ canManage: true, canOverride: true, canNominate: true, canPurge: true, canBlock: true, canAppoint: true, canSeePrivate: true, canSignOff: false });
  });
  it('administrator: nominations and marketing, no purge, block or private details', () => {
    const p = permissions(false, [PLATFORM_ADMIN])!;
    expect(p).toMatchObject({ isPlatformAdmin: true, canNominate: true, canRunMarketing: true, canManage: true, canPurge: false, canBlock: false, canSeePrivate: false, canOverride: false });
    expect(p.roles).toEqual([]);
  });
  it('data steward: purge only', () => {
    expect(permissions(false, [DATA_STEWARD])).toMatchObject({ canPurge: true, canBlock: false, canNominate: false, canManage: false });
  });
  it('moderator (and legacy coordinator): runs sessions, no nominations, no sign-off', () => {
    for (const r of ['moderator', 'coordinator']) {
      const p = permissions(false, [r])!;
      expect(p).toMatchObject({ isModerator: true, canManage: true, canNominate: false, canSignOff: false });
      expect(p.roles).toEqual(['moderator']);
    }
  });
  it('reviewer: signs off, cannot manage or override', () => {
    expect(permissions(false, ['reviewer'])).toMatchObject({ canSignOff: true, canReview: true, canManage: false, canOverride: false });
  });
  it('marketeer: marketing desk only', () => {
    expect(permissions(false, ['marketeer'])).toMatchObject({ canMarket: true, canRunMarketing: false, canReview: false, canManage: false });
  });
});

describe('3-reviewer sign-off', () => {
  const s = (...v: Signoff['v'][]) => Object.fromEntries(v.map((x, i) => [`r${i}`, { v: x, note: '', at: '' }]));
  it('needs 3 agreeing reviewers', () => {
    expect(tally(s('approve', 'approve'))).toBeNull();
    expect(tally(s('approve', 'approve', 'approve'))).toBe('accepted');
    expect(tally(s('reject', 'reject', 'reject'))).toBe('rejected');
    expect(tally(s('approve', 'approve', 'reject'))).toBeNull();
  });
  it('approve + partial reaching 3 is partly accepted', () => {
    expect(tally(s('approve', 'partial', 'approve'))).toBe('partial');
  });
  it('points: partial is half, rejected none', () => {
    expect(pointsFor('correction', 'accepted')).toBe(15);
    expect(pointsFor('correction', 'partial')).toBe(7);
    expect(pointsFor('correction', 'rejected')).toBe(0);
  });
});

describe('contributor ids', () => {
  it('Google and email ids differ and are stable', () => {
    const g = contributorId('g', '1234567890'); const e = contributorId('e', 'Someone@Example.com ');
    expect(g).toMatch(/^g_[0-9a-f]{12}$/); expect(e).toMatch(/^e_[0-9a-f]{12}$/);
    expect(contributorId('e', 'someone@example.com')).toBe(e);
  });
});
