/**
 * Text rules shared by the engine: whether a prompt names the brand, and when two prompts are the
 * same prompt. `brandMatcher` mirrors the database's prompt_names_own_brand() (whole word, any case,
 * names of 3+ characters, trademark symbols dropped, a domain alias's leading label included), so the
 * label shown in review is the label the database will store.
 */

const WORD = '[\\p{L}\\p{N}_]';
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A brand name as people type it: no trademark symbols ("Acme™" is written "Acme"). */
export const cleanBrandName = (name: string) => name.replace(/[™®©]/g, '').trim();

/** Every form of the brand's names that counts as naming it, as the database rule builds them. */
function brandForms(names: string[]): string[] {
  const raw = names.map((n) => cleanBrandName(n).toLowerCase()).filter(Boolean);
  const labels = raw.filter((n) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(n)).map((n) => n.split('.')[0]);
  return [...new Set([...raw, ...labels])].filter((n) => n.length >= 3);
}

export function brandMatcher(names: string[]): (text: string) => boolean {
  const clean = brandForms(names);
  if (!clean.length) return () => false;
  const re = new RegExp(`(?<!${WORD})(?:${clean.map(escape).join('|')})(?!${WORD})`, 'iu');
  return (text: string) => re.test(text.toLowerCase());
}

/** Lower case, no punctuation, single spaces: two prompts equal here are the same prompt. */
export function normPrompt(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

const STOP = new Set(['the', 'a', 'an', 'for', 'of', 'to', 'in', 'and', 'or', 'is', 'are', 'what', 'which', 'how', 'best', 'my', 'i', 'with', 'on', 'do', 'does', 'can']);
const tokens = (s: string) => new Set(normPrompt(s).split(' ').filter((w) => w && !STOP.has(w)));

/** Jaccard overlap of content words: 0.8+ means one prompt is a light rewording of the other. */
export function similarity(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

export const NEAR_DUPLICATE = 0.8;

/*
 * How much a search query reads like a prompt someone asked an AI assistant.
 *
 * Long queries alone are a weak signal (part numbers, pasted titles). Prompts combine several:
 * they open with a question word, talk about the asker ("I", "my team"), compare or ask for a
 * recommendation, name who it is for ("for a small clinic"), end with "?", and run long. Scored
 * the same way in the discovery_search_questions pipe; keep the two in step.
 */
const QUESTION_OPENER = /^(how|what|which|who|where|when|why|can|could|do|does|did|is|are|was|were|should|would|will|may|might)\b/i;
const COMPARE_OR_RECOMMEND = /\b(vs|versus|alternatives?|compare[ds]?|comparison|best|top|recommend(ed|ations?)?|reviews?|pros and cons|worth it|better than)\b/i;
const CONVERSATIONAL = /\b(i|my|me|we|our|us|you|your)\b/i;
const AUDIENCE = /\bfor (a|an|my|our|small|large|startups?|teams?|beginners|businesses|companies|nonprofits?|schools?|agencies)\b/i;
/** AI Mode follow-ups that leak into Search Console ("yes", "ok go on") are not prompts. */
const REPLY_ARTIFACT = /^(yes|yeah|yep|no|ok|okay|sure|go on|continue|thanks|thank you)\b[\s?!.,]*\w{0,12}[\s?!.,]*$/i;

export function promptLikeness(query: string): number {
  const q = query.trim();
  if (!q || REPLY_ARTIFACT.test(q)) return 0;
  const words = q.split(/\s+/).length;
  let score = 0;
  if (words >= 5) score += 1;
  if (words >= 7) score += 1;
  if (words >= 10) score += 1;
  if (QUESTION_OPENER.test(q)) score += 2;
  if (q.endsWith('?')) score += 1;
  if (COMPARE_OR_RECOMMEND.test(q)) score += 1;
  if (CONVERSATIONAL.test(q)) score += 1;
  if (AUDIENCE.test(q)) score += 1;
  return score;
}

/** Scores at or above this read like prompts: 10+ words alone, or shorter queries with a question, comparison, audience or first person. */
export const PROMPT_LIKE = 3;
