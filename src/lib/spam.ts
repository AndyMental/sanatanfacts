/**
 * Spam check for incoming submissions (web, email, WhatsApp).
 *
 * Two layers:
 *  1. Rules (free, pure, unit-tested in spam.test.ts): sales and SEO wording, off-topic text,
 *     forwarded/cold-pitch subjects, many links, and senders already confirmed as spam.
 *  2. TypeSafe Jev (when TYPESAFE_API_KEY is set): four yes/no judgments in one request
 *     (selling, on topic, abusive, meaningless). About $0.042 per million input tokens,
 *     so roughly $0.00002 per post. If the key is missing or the call fails, the rules decide alone.
 *
 * Result: `spam` goes to the "Likely spam" lane (hidden, out of the first-in-first-out queue, no
 * auto-reply); `maybe` stays in the queue with a tag; `ok` is untouched. Nothing is deleted
 * automatically: a moderator confirms (rejects and blocks the sender) or releases it.
 */
import { redis } from './store';

export type SpamLevel = 'spam' | 'maybe' | 'ok';
export type SpamAI = { selling: number; onTopic: number; abusive: number; meaningless: number };
export type SpamVerdict = { level: SpamLevel; score: number; why: string[]; ai: SpamAI | null; at: string; by?: string; released?: boolean };
export type SpamInput = { channel: string; contributor: string; target: string; kind: string; text: string; links: string[]; fields?: Record<string, string> };

export const SPAM_AT = 0.7;
export const MAYBE_AT = 0.4;

const SALES = [
  /\bseo\b/i, /back-?links?/i, /guest ?post/i, /\brank(ing|ings)?\b.{0,30}\bgoogle\b|\bgoogle\b.{0,30}\b(1st|first|top) page/i,
  /price ?list|our (packages|services|pricing)/i, /(digital )?marketing (services|agency|campaign)/i, /web ?(site)? ?design(ing)? (services|company)/i,
  /increase (your )?(traffic|sales|leads|visibility|followers)/i, /\bleads?\b.{0,20}\b(generation|for your business)/i,
  /\b(crypto|bitcoin|forex|casino|betting|loan offer|viagra)\b/i, /dear (sir|madam|business owner|website owner)/i,
  /\b(listed on|submitted to) .{0,40}(directory|launches)/i, /\bdomain (name )?(expir|for sale|renewal)/i,
  /reply (with|back) .{0,20}(interested|yes)/i, /(limited|special) offer|discount of \d+%/i, /\bunsubscribe\b/i,
];
const ON_TOPIC = /\b(sanatan|dharma|veda|vedic|gita|gītā|upanishad|purana|ramayana|mahabharata|krishna|krsna|shiva|śiva|vishnu|rama|rāma|devi|shloka|sloka|verse|scripture|mantra|temple|puja|pūjā|karma|yoga|moksha|atman|brahman|sanskrit|rishi|guru|hindu|festival|diwali|holi|navratri|ganesh|hanuman)\b/i;
const DEVANAGARI = /[ऀ-ॿ]/;

/** Rule score in [0, 1] with reasons. Pure. */
export function ruleScore(s: SpamInput, opts: { knownSpammer?: boolean } = {}): { score: number; why: string[] } {
  const why: string[] = [];
  let score = 0;
  const text = `${s.text} ${Object.values(s.fields ?? {}).join(' ')}`;
  const hits = SALES.filter((r) => r.test(text)).length;
  if (hits) { score += Math.min(0.75, 0.3 * hits); why.push(`sales or SEO wording (${hits})`); }
  const onTopic = ON_TOPIC.test(text) || DEVANAGARI.test(text);
  if (!onTopic) { score += 0.2; why.push('no Sanatan topic mentioned'); }
  else score -= 0.3;
  if (s.target !== 'new') score -= 0.2; // about a specific entry
  if (s.channel === 'email' && /^\s*(re|fw|fwd)\s*:/i.test(s.text) && !onTopic) { score += 0.15; why.push('forwarded or reply subject from a first contact'); }
  if (s.links.length > 3) { score += 0.15; why.push(`${s.links.length} links`); }
  if (opts.knownSpammer) { score += 0.6; why.push('sender sent spam before'); }
  return { score: Math.max(0, Math.min(1, Math.round(score * 100) / 100)), why };
}

/** Combine rules and AI into one score and level. Pure. */
export function combine(rule: { score: number; why: string[] }, ai: SpamAI | null): { level: SpamLevel; score: number; why: string[] } {
  const why = [...rule.why];
  let score = rule.score;
  if (ai) {
    const aiSpam = Math.max(ai.selling * (1 - 0.7 * ai.onTopic), ai.abusive, ai.meaningless * (1 - ai.onTopic));
    score = 0.7 * aiSpam + 0.3 * rule.score;
    if (aiSpam >= 0.85) score = Math.max(score, aiSpam); // a confident AI verdict stands on its own
    if (ai.selling >= 0.5) why.push(`AI: selling or advertising (${Math.round(ai.selling * 100)}%)`);
    if (ai.abusive >= 0.5) why.push(`AI: abusive (${Math.round(ai.abusive * 100)}%)`);
    if (ai.meaningless >= 0.5) why.push(`AI: no real content (${Math.round(ai.meaningless * 100)}%)`);
    if (ai.onTopic < 0.3) why.push(`AI: off topic (${Math.round(ai.onTopic * 100)}% on topic)`);
  }
  score = Math.round(score * 100) / 100;
  return { level: score >= SPAM_AT ? 'spam' : score >= MAYBE_AT ? 'maybe' : 'ok', score, why };
}

/** TypeSafe Jev: four judgments in one request. Null when not configured or on any failure. */
export async function aiJudge(s: SpamInput): Promise<SpamAI | null> {
  if (!process.env.TYPESAFE_API_KEY) return null;
  try {
    const { TypeSafeClient } = await import('@typesafe-ai/sdk');
    const client = new TypeSafeClient({ timeout: 4000, retry: { maxRetries: 1 }, logLevel: 'error' });
    const { answers } = await client.systemOne({
      state: {
        site: 'Sanatan Facts: a community-checked reference on Sanatana Dharma (Hindu) scriptures, terms and common misconceptions. People send corrections, sources and insights about its entries.',
        submission: { channel: s.channel, about_entry: s.target === 'new' ? 'none (general message)' : s.target, kind: s.kind, text: s.text.slice(0, 4000), links: s.links.slice(0, 5) },
      },
      questions: {
        selling: { type: 'noul', instructions: 'Is the author of `submission.text` trying to sell, advertise or pitch a product, service, website or offer to the site owners or readers (for example SEO, marketing, web design, directory listings, loans, crypto)?' },
        onTopic: { type: 'noul', instructions: 'Is `submission.text` about Sanatana Dharma or Hindu scriptures, practices, terms, history or culture, or about the content of the Sanatan Facts site (a correction, source, question or insight)?' },
        abusive: { type: 'noul', instructions: 'Is `submission.text` abusive, hateful, sexually explicit, or harassing toward a person or a community?' },
        meaningless: { type: 'noul', instructions: 'Is `submission.text` random characters, meaningless filler or an empty test message with no real content?' },
      },
    });
    const n = (k: string) => Number((answers as Record<string, { noul: number }>)[k]?.noul ?? 0);
    return { selling: n('selling'), onTopic: n('onTopic'), abusive: n('abusive'), meaningless: n('meaningless') };
  } catch {
    return null;
  }
}

/** Full check: confirmed-spammer lookup, rules, AI. Never throws. */
export async function checkSpam(s: SpamInput): Promise<SpamVerdict> {
  let knownSpammer = false;
  try { const [m] = await redis<number>(['SISMEMBER', 'spam:senders', s.contributor]); knownSpammer = m === 1; } catch { /* store down: rules only */ }
  const rule = ruleScore(s, { knownSpammer });
  const ai = await aiJudge(s);
  return { ...combine(rule, ai), ai, at: new Date().toISOString() };
}
