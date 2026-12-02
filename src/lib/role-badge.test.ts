import { describe, expect, it } from 'vitest';
import { roleBadge } from './role-badge';

describe('roleBadge', () => {
  it('defaults to contributor', () => {
    expect(roleBadge({}).label).toBe('Contributor');
    expect(roleBadge({ roles: [] }).all).toEqual(['Contributor']);
  });
  it('picks the highest role for the colour and lists all', () => {
    const b = roleBadge({ roles: ['reviewer', 'moderator'] });
    expect(b.key).toBe('moderator');
    expect(b.all).toEqual(['Moderator', 'Reviewer']);
  });
  it('puts the super admin first', () => {
    expect(roleBadge({ superAdmin: true, staff: ['data-steward'] }).all).toEqual(['Super admin', 'Data steward']);
  });
});
