import { createHash } from 'crypto';
import { utcDay } from '@/lib/dates/utc';

/**
 * Text normalisation for perception statements.
 *
 * Two jobs: turning a model's label into a stable key (so "Easy setup", "easy set-up" and
 * "easy setup." are one term), and checking that a quote really appears in the answer. The old
 * sentiment detector compared lowercased text only, so a quote spanning **bold** or a [link](…)
 * never matched and the theme was silently dropped. Here both sides lose their markdown first.
 */

/** Strip markdown syntax that models drop when they quote: emphasis, links, code, headings, list markers, citation markers. */
function stripMarkdown(s: string): string {
  return (s ?? '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')          // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')         // links -> text
    .replace(/\[(?:cite|source)?[:\s]*[\d.,\s-]+\]/gi, ' ') // [1], [cite: 1.1.2]
    .replace(/`{1,3}([^`]*)`{1,3}/g, '$1')
    .replace(/(\*\*|__|\*|_|~~)/g, '')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/\|/g, ' ');
}

/** Comparable form: markdown gone, quotes and dashes unified, lowercase, whitespace collapsed. */
export function flatten(s: string): string {
  return stripMarkdown(s)
    .replace(/[‘’‛`´]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\u00a0/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Whether `quote` appears in `answerFlat` (an already-flattened answer). Tolerates a trailing
 * full stop and an ellipsis the model added, and accepts a quote whose first and last 5 words both
 * appear in order when the middle was lightly paraphrased (models often collapse a list).
 */
export function quoteAppears(answerFlat: string, quote: string): boolean {
  const q = flatten(quote).replace(/^[.…\s"']+|[.…\s"']+$/g, '');
  if (q.length < 6) return false;
  if (answerFlat.includes(q)) return true;
  const words = q.split(' ');
  if (words.length < 12) return false;
  const head = words.slice(0, 5).join(' ');
  const tail = words.slice(-5).join(' ');
  const i = answerFlat.indexOf(head);
  if (i < 0) return false;
  const j = answerFlat.indexOf(tail, i + head.length);
  // The span between must stay close to the quote's own length, or this is two unrelated sentences.
  return j > 0 && j + tail.length - i <= q.length * 1.6;
}

/** Stable key for an attribute / objection term. */
export function termKey(term: string): string {
  return flatten(term)
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\b(the|a|an|very|really|quite)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/** Title-cased display label from a term ("easy setup" -> "Easy setup"). */
export function termLabel(term: string): string {
  const t = term.trim().replace(/\s+/g, ' ');
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

/** Stable key for a claim's wording (brand-insensitive would over-merge; keep it literal). */
export function claimKey(claim: string): string {
  const k = flatten(claim).replace(/[^a-z0-9$%.' ]+/g, ' ').replace(/\s+/g, ' ').replace(/\.$/, '').trim();
  return createHash('sha1').update(k).digest('hex').slice(0, 24);
}

/**
 * Deterministic UUID (v5-shaped) from parts, so a retried analysis produces identical statement ids
 * and Tinybird's Events API dedup keeps a retry from double counting.
 */
export function stableUuid(...parts: string[]): string {
  const h = createHash('sha1').update(parts.join('|')).digest('hex');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Monday (UTC) of the week `d` falls in, as YYYY-MM-DD. */
export function weekOf(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (x.getUTCDay() + 6) % 7; // 0 = Monday
  x.setUTCDate(x.getUTCDate() - dow);
  return utcDay(x);
}

/** 0 = Monday … 6 = Sunday, stable per workspace, so weekly runs spread over the week. */
export function scanDayOf(workspaceId: string): number {
  return parseInt(createHash('sha1').update(workspaceId).digest('hex').slice(0, 8), 16) % 7;
}
