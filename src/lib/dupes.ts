/**
 * Duplicate check (pure; unit-tested in dupes.test.ts).
 * Scores two submissions on several dimensions at once: same entry, same kind, wording (word and
 * 3-letter-shingle overlap), shared links, same cited reference, same proposed term, same sighting link,
 * and same contributor. A score of DUP_THRESHOLD or more makes the newer item a "possible duplicate" of the
 * older one; a reviewer or moderator then confirms or dismisses it (one confirmation is enough).
 */
export const DUP_THRESHOLD = 0.55;

export type DupInput = {
  id: string; contributor: string; target: string; kind: string; text: string; links: string[];
  fields: Record<string, string>; submitted: string;
};

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/https?:\/\/\S+/g, ' ').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set('the a an and or of to in is it this that for on with as by at be are was were from not but has have had which who what when where how why its their there these those they them he she his her you your i we our my me so if do does did can could would should will about into than then also just very more most some any all no yes'.split(' '));
const words = (s: string) => new Set(norm(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w)));
const shingles = (s: string) => { const t = norm(s).replace(/ /g, ''); const out = new Set<string>(); for (let i = 0; i + 3 <= t.length; i++) out.add(t.slice(i, i + 3)); return out; };
const jaccard = (a: Set<string>, b: Set<string>) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };
export const normUrl = (u: string) => { try { const x = new URL(u); return `${x.hostname.replace(/^www\./, '')}${x.pathname.replace(/\/+$/, '')}`.toLowerCase(); } catch { return u.trim().toLowerCase(); } };
const same = (a?: string, b?: string) => !!a && !!b && norm(a) === norm(b) && norm(a).length > 1;

export function dupScore(a: DupInput, b: DupInput): { score: number; why: string[] } {
  const why: string[] = []; let score = 0;
  if (a.target === b.target && a.target !== 'new') { score += 0.25; why.push('same entry'); }
  if (a.kind === b.kind) { score += 0.1; why.push('same kind'); }
  const w = jaccard(words(a.text), words(b.text)); const sh = jaccard(shingles(a.text), shingles(b.text));
  const text = Math.max(w, sh * 0.9);
  if (text >= 0.2) { score += Math.min(0.4, text * 0.55); why.push(`similar wording (${Math.round(text * 100)}%)`); }
  const la = new Set(a.links.map(normUrl)); if (b.links.some((l) => la.has(normUrl(l)))) { score += 0.2; why.push('same link'); }
  if (same(a.fields.reference, b.fields.reference)) { score += 0.15; why.push('same reference'); }
  if (same(a.fields.term, b.fields.term)) { score += 0.45; why.push('same proposed term'); }
  if (a.fields.url && b.fields.url && normUrl(a.fields.url) === normUrl(b.fields.url)) { score += 0.45; why.push('same post online'); }
  if (a.contributor === b.contributor) { score += 0.05; why.push('same person'); }
  return { score: Math.min(1, Math.round(score * 100) / 100), why };
}

/** Best matches for `item` among earlier submissions (older items are the originals). */
export function findDups(item: DupInput, pool: DupInput[], max = 3) {
  return pool.filter((p) => p.id !== item.id && p.submitted <= item.submitted)
    .map((p) => ({ id: p.id, ...dupScore(item, p) }))
    .filter((h) => h.score >= DUP_THRESHOLD)
    .sort((x, y) => y.score - x.score).slice(0, max);
}
