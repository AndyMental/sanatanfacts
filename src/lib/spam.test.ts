import { describe, expect, it } from 'vitest';
import { combine, ruleScore, type SpamInput } from './spam';

const base: SpamInput = { channel: 'email', contributor: 'e_x', target: 'new', kind: 'insight', text: '', links: [] };

describe('ruleScore', () => {
  it('flags an SEO pitch from a first contact', () => {
    const r = ruleScore({ ...base, text: 'Re: Website launches\n\nDear Sir, we offer SEO services and backlinks to get your site on Google first page. Price list attached.' });
    expect(r.score).toBeGreaterThanOrEqual(0.7);
    expect(r.why.join(' ')).toMatch(/sales/);
  });
  it('leaves a genuine insight alone', () => {
    const r = ruleScore({ ...base, channel: 'web', text: 'In the Bhagavad Gita 2.47, karma yoga is described as action without attachment to results.' });
    expect(r.score).toBeLessThan(0.4);
  });
  it('accepts Devanagari text as on topic', () => {
    expect(ruleScore({ ...base, text: 'कर्मण्येवाधिकारस्ते मा फलेषु कदाचन' }).score).toBe(0);
  });
  it('lowers the score for posts about an entry', () => {
    const a = ruleScore({ ...base, text: 'this is wrong' });
    const b = ruleScore({ ...base, target: 'karma', text: 'this is wrong' });
    expect(b.score).toBeLessThan(a.score);
  });
  it('adds weight for known spammers and many links', () => {
    const r = ruleScore({ ...base, text: 'hello', links: ['https://a', 'https://b', 'https://c', 'https://d'] }, { knownSpammer: true });
    expect(r.score).toBeGreaterThanOrEqual(0.7);
  });
});

describe('combine', () => {
  it('uses rules alone without AI', () => {
    expect(combine({ score: 0.75, why: [] }, null).level).toBe('spam');
    expect(combine({ score: 0.5, why: [] }, null).level).toBe('maybe');
    expect(combine({ score: 0.1, why: [] }, null).level).toBe('ok');
  });
  it('lets the AI clear an on-topic post the rules disliked', () => {
    const v = combine({ score: 0.6, why: [] }, { selling: 0.05, onTopic: 0.95, abusive: 0.01, meaningless: 0.02 });
    expect(v.level).toBe('ok');
  });
  it('catches selling the rules missed', () => {
    const v = combine({ score: 0.2, why: [] }, { selling: 0.97, onTopic: 0.05, abusive: 0, meaningless: 0.1 });
    expect(v.level).toBe('spam');
    expect(v.why.join(' ')).toMatch(/selling/);
  });
  it('catches abuse even when on topic', () => {
    expect(combine({ score: 0, why: [] }, { selling: 0, onTopic: 0.9, abusive: 0.95, meaningless: 0 }).level).toBe('spam');
  });
});
