import { describe, it, expect } from 'vitest';
import { dupScore, findDups, DUP_THRESHOLD, type DupInput } from './dupes';
import { inTurn } from './flow';

const base = (o: Partial<DupInput>): DupInput => ({ id: 'a', contributor: 'g_1111', target: 'dictionary/krishna', kind: 'correction', text: '', links: [], fields: {}, submitted: '2026-12-01T00:00:00Z', ...o });

describe('duplicate check', () => {
  it('flags the same correction on the same entry in other words', () => {
    const a = base({ id: 'a', text: 'Krishna had 16,108 wives according to the Bhagavata Purana 10.59, not 16,000 as written here.' });
    const b = base({ id: 'b', contributor: 'g_2222', submitted: '2026-12-02T00:00:00Z', text: 'The Bhagavata Purana 10.59 says Krishna had 16,108 wives, the entry says 16,000.' });
    const r = dupScore(b, a);
    expect(r.score).toBeGreaterThanOrEqual(DUP_THRESHOLD);
    expect(r.why).toContain('same entry');
  });
  it('flags the same sighting link even with different words', () => {
    const a = base({ id: 'a', kind: 'sighting', target: 'new', fields: { url: 'https://www.reddit.com/r/x/comments/abc/' }, text: 'misleading post' });
    const b = base({ id: 'b', kind: 'sighting', target: 'new', contributor: 'g_2', submitted: '2026-12-03T00:00:00Z', fields: { url: 'https://reddit.com/r/x/comments/abc' }, text: 'this thread spreads a wrong claim' });
    expect(findDups(b, [a]).map((h) => h.id)).toEqual(['a']);
  });
  it('does not flag different points on the same entry', () => {
    const a = base({ id: 'a', text: 'The birthplace is Mathura, see Harivamsa.' });
    const b = base({ id: 'b', contributor: 'g_2', kind: 'insight', submitted: '2026-12-02T00:00:00Z', text: 'Many Vaishnava traditions celebrate Janmashtami at midnight with fasting.' });
    expect(dupScore(b, a).score).toBeLessThan(DUP_THRESHOLD);
  });
  it('only looks at earlier items (the earlier one is the original)', () => {
    const a = base({ id: 'a', text: 'same words here about the verse', submitted: '2026-12-05T00:00:00Z' });
    const b = base({ id: 'b', text: 'same words here about the verse', submitted: '2026-12-01T00:00:00Z' });
    expect(findDups(b, [a])).toEqual([]);
  });
});

describe('first in, first out', () => {
  const sub = (id: string, o: Record<string, unknown> = {}) => ({ id, status: 'pending', contributor: 'g_other', signoffs: {}, ...o }) as never;
  it('gives a reviewer the oldest items, skipping their own, already signed and escalated ones', () => {
    const q = [sub('1', { contributor: 'me' }), sub('2', { signoffs: { me: { v: 'approve' } } }), sub('3', { escalated: { at: '', reason: '' } }), sub('4'), sub('5'), sub('6', { pastReviewers: ['me'] }), sub('7')];
    expect([...inTurn(q, 'me', 2)]).toEqual(['4', '5']);
  });
});
