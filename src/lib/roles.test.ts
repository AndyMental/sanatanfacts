import { describe, expect, it } from 'vitest';
import { permissions, PLATFORM_ADMIN } from './roles';
import { contributorId } from './store';

describe('volunteer desk permissions', () => {
  it('turns away people with no staff or reviewing role', () => {
    expect(permissions(false, [])).toBeNull();
    expect(permissions(false, ['moderator', 'marketeer'])).toBeNull();
  });
  it('super admin: everything, incl. private contact details', () => {
    const p = permissions(true, [])!;
    expect(p).toMatchObject({ isAdmin: true, canManage: true, canGrantCoordinator: true, canSeePrivate: true });
  });
  it('platform admin: manages, grants coordinator, but no private details', () => {
    const p = permissions(false, [PLATFORM_ADMIN])!;
    expect(p).toMatchObject({ isAdmin: false, isPlatformAdmin: true, canManage: true, canGrantCoordinator: true, canSeePrivate: false });
    expect(p.roles).toEqual([]); // staff role never leaks into the volunteer role list
  });
  it('coordinator: manages but cannot grant coordinator', () => {
    expect(permissions(false, ['coordinator'])).toMatchObject({ canManage: true, canGrantCoordinator: false, canSeePrivate: false });
  });
  it('reviewer: desk access only, no management', () => {
    expect(permissions(false, ['reviewer'])).toMatchObject({ isReviewer: true, canManage: false, canGrantCoordinator: false });
  });
  it('ignores unknown role strings', () => {
    expect(permissions(false, ['root', 'admin'])).toBeNull();
  });
});

describe('contributor ids', () => {
  it('Google and email ids differ and are stable', () => {
    const g = contributorId('g', '1234567890'); const e = contributorId('e', 'Someone@Example.com ');
    expect(g).toMatch(/^g_[0-9a-f]{12}$/); expect(e).toMatch(/^e_[0-9a-f]{12}$/);
    expect(contributorId('e', 'someone@example.com')).toBe(e); // case and spaces do not matter
  });
});
