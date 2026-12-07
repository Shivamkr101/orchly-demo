/**
 * Site Fix Engine: the vocabulary every part speaks. FixChangeType
 * is what a fix needs in units a writer can promise: checks declare `fixedBy` in it, writers declare
 * support in it, and routing is the intersection. FixChange is one proposed change; the outcomes are
 * what preview, apply and undo report. Pure, so safe to import in the browser.
 */
import { z } from 'zod';

// What a fix needs

const PAGE_FIELDS = ['title', 'description', 'canonical', 'robots', 'og_title', 'og_description', 'og_image', 'schema'] as const;
export type PageField = (typeof PAGE_FIELDS)[number];

/**
 * Every unit of change a writer can promise.
 *
 *   page fields   one page's head value, as the CMS or SEO plugin stores it
 *   link          re-point a link inside a page body
 *   robots_txt    the robots.txt file
 *   redirect      one redirect rule (path or prefix)
 *   header        a response header on a path
 *   https         serve the site on HTTPS only (redirect http:// to https://)
 *   markup        an element or attribute in a template: img sizes, a second title tag, hreflang
 *   sitemap       how the sitemap is generated
 *   rendering     what the server sends before JavaScript runs, and the status codes it sends
 *   copy          the body copy of a page
 */
export const FIX_CHANGE_TYPES = [
  ...PAGE_FIELDS, 'link', 'robots_txt', 'redirect', 'header', 'https', 'markup', 'sitemap', 'rendering', 'copy',
] as const;
export type FixChangeType = (typeof FIX_CHANGE_TYPES)[number];

// One proposed change

const pathOrUrl = z.string().min(1).max(2000);

const FixChangeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('page'),
    url: z.string().url().describe('The live page URL.'),
    field: z.enum(PAGE_FIELDS),
    value: z.string().nullable().describe('New value. null removes the value Orchly set, restoring what the site shows without it. For schema, the complete JSON-LD as a JSON string.'),
    schema_mode: z.enum(['append', 'replace']).optional().describe('schema only. append adds a JSON-LD block; replace also hides the existing schema on this page.'),
    cms_field: z.string().max(200).optional().describe('Headless CMS only: the exact field that holds this value (e.g. seo.metaDescription), when the person said which. Leave out otherwise; Orchly works it out from the publish mapping and the live page.'),
  }),
  z.object({
    kind: z.literal('link'),
    url: z.string().url().describe('The live page whose body contains the link.'),
    from: z.string().min(1).describe('The link target to replace, exactly as found on the page (absolute or relative).'),
    to: z.string().min(1).describe('The new link target.'),
  }),
  z.object({
    kind: z.literal('text'),
    url: z.string().url().describe('The live page whose body contains the passage.'),
    find: z.string().min(2).max(2000).describe('The exact text to replace, as it reads on the page, within one heading, paragraph or list item.'),
    replace: z.string().max(5000).describe('What replaces it. An empty string removes it.'),
    all: z.boolean().optional().describe('Replace every occurrence on the page, not only the first. Default false.'),
    cms_field: z.string().max(200).optional().describe('Headless CMS only: the exact field that holds this value (e.g. seo.metaDescription), when the person said which. Leave out otherwise; Orchly works it out from the publish mapping and the live page.'),
  }),
  z.object({
    kind: z.literal('robots_txt'),
    value: z.string().nullable().describe('The complete robots.txt file. null removes the override and restores what the site generates.'),
  }),
  z.object({
    kind: z.literal('redirect'),
    from: pathOrUrl.describe('URL or path on the site to redirect from. End with * for a prefix rule.'),
    to: z.string().nullable().describe('A path on the site or a full URL. null removes the redirect.'),
    status: z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(308), z.literal(410)]).optional().describe('Default 301. 410 marks the page as permanently gone.'),
  }),
  z.object({
    kind: z.literal('header'),
    path: pathOrUrl.describe('Path the header applies to. End with * for every path under it; "/*" is the whole site.'),
    name: z.string().min(1).max(100).regex(/^[A-Za-z0-9-]+$/).describe('Header name, e.g. Cache-Control or X-Robots-Tag.'),
    value: z.string().max(2000).nullable().describe('Header value. null removes a header Orchly set.'),
  }),
  z.object({
    kind: z.literal('https'),
    enabled: z.boolean().describe('true redirects every http:// request to https:// with a 301.'),
  }),
  z.object({
    kind: z.literal('code'),
    instruction: z.string().min(20).max(4000).describe(
      'What to change in the site\'s code, precisely enough for an engineer: the element or setting, the rule, and how to tell it is done. ' +
      'Name the affected template or component if you know it.',
    ),
    urls: z.array(z.string().url()).min(1).max(25).describe('Affected pages, so the change can be verified on them.'),
    covers: z.array(z.enum(FIX_CHANGE_TYPES)).min(1).describe('The kinds of change this code change makes, e.g. ["markup"].'),
  }),
]);

export type FixChange = z.infer<typeof FixChangeSchema>;
type FixChangeKind = FixChange['kind'];

export const FixChangesSchema = z.array(FixChangeSchema).min(1).max(500);

/** What a change makes, in FixChangeType units. A code change makes what it says it covers. */
export function changeTypes(change: FixChange): FixChangeType[] {
  switch (change.kind) {
    case 'page': return [change.field];
    case 'text': return ['copy'];
    case 'code': return [...new Set(change.covers)];
    default: return [change.kind];
  }
}

/** The label key for one change: its field for a page change, its kind otherwise. */
export function changeField(change: FixChange): string {
  return change.kind === 'page' ? change.field : change.kind;
}

/** What the change is about, for the "Where" column. */
export function changeTarget(change: FixChange): string {
  switch (change.kind) {
    case 'page': case 'link': case 'text': return change.url;
    case 'redirect': return change.from;
    case 'header': return change.path;
    case 'code': return change.urls[0]!;
    case 'robots_txt': return 'robots.txt';
    case 'https': return 'Whole site';
  }
}

/** The page URL a change lands on, when it has one. Site-wide changes have none. */
export function changeUrl(change: FixChange): string | null {
  return change.kind === 'page' || change.kind === 'link' || change.kind === 'text' ? change.url : change.kind === 'code' ? change.urls[0]! : null;
}

/** The value the change sets, as the panel shows it. */
export function proposedValue(change: FixChange): string | null {
  switch (change.kind) {
    case 'page': return change.value;
    case 'link': return change.to;
    case 'text': return change.replace;
    case 'robots_txt': return change.value;
    case 'redirect': return change.status === 410 ? '410 Gone' : change.to === null ? null : `${change.status ?? 301} to ${change.to}`;
    case 'header': return change.value === null ? null : `${change.name}: ${change.value}`;
    case 'https': return change.enabled ? 'HTTPS only' : 'Off';
    case 'code': return change.instruction;
  }
}

export const FIELD_LABEL: Record<string, string> = {
  title: 'Title',
  description: 'Meta description',
  canonical: 'Canonical URL',
  robots: 'Robots directives',
  og_title: 'Social title',
  og_description: 'Social description',
  og_image: 'Social image',
  schema: 'Structured data',
  link: 'Link',
  robots_txt: 'robots.txt',
  redirect: 'Redirect',
  header: 'Response header',
  https: 'HTTPS',
  markup: 'Template',
  sitemap: 'Sitemap',
  rendering: 'Rendering',
  copy: 'Page copy',
  text: 'Page text',
  code: 'Code change',
};

/** Undo the HTML escapes a CMS stores text with, so a passage matches however it was saved. */
const decodeEntities = (s: string) => s
  .replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#0*39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
const encodeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Find `find` in `text` treating straight and curly quotes, and any run of whitespace, as the same,
 * and return where each match sits in the ORIGINAL text, so only the matched characters change and
 * the rest of the paragraph keeps its own quotes and spacing.
 */
function looseMatches(text: string, find: string, all: boolean): [number, number][] {
  const norm = (c: string) => (/[\u2018\u2019]/.test(c) ? "'" : /[\u201c\u201d]/.test(c) ? '"' : c);
  // Loose copy of the text with each loose character's start index in the original.
  let loose = '';
  const at: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (/\s/.test(c)) {
      if (loose.endsWith(' ')) continue;
      loose += ' ';
    } else {
      loose += norm(c);
    }
    at.push(i);
  }
  at.push(text.length);
  const target = find.split('').map(norm).join('').replace(/\s+/g, ' ');
  const out: [number, number][] = [];
  let from = 0;
  for (let k = loose.indexOf(target, from); k >= 0; k = loose.indexOf(target, from)) {
    const endLoose = k + target.length;
    // The original end: the last matched character's index plus one.
    out.push([at[k]!, at[endLoose - 1]! + 1]);
    if (!all) break;
    from = endLoose;
  }
  return out;
}

function spliceAll(text: string, spans: [number, number][], replace: string): string {
  let out = '';
  let from = 0;
  for (const [s, e] of spans) { out += text.slice(from, s) + replace; from = e; }
  return out + text.slice(from);
}

/**
 * Replace a passage in the TEXT of an HTML body, never inside a tag or an attribute: "Nimble" in an
 * href or a class is not the page's copy. Matching ignores HTML escapes, curly versus straight
 * quotes and whitespace, so the passage matches however the CMS stored it; only the matched
 * characters change. A passage split by markup (half of it bold) is not matched, and the writer
 * says so rather than guess.
 */
export function replaceTextInHtml(html: string, find: string, replace: string, all = false): { html: string; count: number } {
  let count = 0;
  const parts = html.split(/(<[^>]*>)/);
  for (let i = 0; i < parts.length; i += 2) {
    if (!all && count) break;
    const raw = parts[i]!;
    if (!raw) continue;
    const text = decodeEntities(raw);
    const spans = looseMatches(text, find, all);
    if (!spans.length) continue;
    count += spans.length;
    parts[i] = encodeText(spliceAll(text, spans, replace));
  }
  return { html: count ? parts.join('') : html, count };
}

/** The same replacement over a plain string (a Sanity span), with the same matching. */
export function replaceTextInString(text: string, find: string, replace: string, all = false): { text: string; count: number } {
  const spans = looseMatches(text, find, all);
  return spans.length ? { text: spliceAll(text, spans, replace), count: spans.length } : { text, count: 0 };
}

/**
 * Point every `<a href>` that targets `from` at `to`. Relative and absolute forms of the same URL
 * match, fragments and a trailing slash are ignored. Block-editor attributes carrying the same URL
 * are updated too, so the editor does not flag the block as changed outside it.
 */
export function replaceLinkHref(html: string, pageUrl: string, from: string, to: string): { html: string; count: number } {
  const norm = (href: string): string => {
    try {
      const u = new URL(href.trim(), pageUrl);
      u.hash = '';
      return u.toString().replace(/\/+$/, '');
    } catch {
      return href.trim();
    }
  };
  const target = norm(from);
  let count = 0;

  let out = html.replace(/(<a\b[^>]*?\bhref\s*=\s*)(["'])(.*?)\2/gi, (match, pre: string, quote: string, value: string) => {
    if (norm(value.replace(/&amp;/g, '&')) !== target) return match;
    count += 1;
    const safe = to.replace(/&/g, '&amp;').replace(quote === '"' ? /"/g : /'/g, quote === '"' ? '&quot;' : '&#39;');
    return `${pre}${quote}${safe}${quote}`;
  });

  if (count > 0) {
    const json = (s: string) => JSON.stringify(s).slice(1, -1);
    for (const key of ['url', 'href']) {
      out = out.split(`"${key}":"${json(from)}"`).join(`"${key}":"${json(to)}"`);
    }
  }
  return { html: out, count };
}

// Writers, as the browser sees them

/** Everything that can carry a change to a site. One writer each. */
export const TRANSPORTS = ['wordpress', 'webflow', 'ghost', 'sanity', 'framer', 'github', 'cloudflare'] as const;
export type Transport = (typeof TRANSPORTS)[number];

export const TRANSPORT_LABEL: Record<Transport, string> = {
  wordpress: 'WordPress',
  webflow: 'Webflow',
  ghost: 'Ghost',
  sanity: 'Sanity',
  framer: 'Framer',
  github: 'GitHub',
  cloudflare: 'Cloudflare',
};

/**
 * How a writer lands a change, which is what the person is agreeing to.
 *
 *   direct        written to the site now, undoable from Orchly
 *   pull_request  written into a branch; a developer reviews and merges
 *   edge_rule     an override served in front of the site; the source still says the old thing
 */
export type WriteMode = 'direct' | 'pull_request' | 'edge_rule';

// Outcomes

export interface FixPreviewRow {
  index: number;
  kind: FixChangeKind;
  field: string;
  fieldLabel: string;
  target: string;
  /** Live on the site now. undefined = not checked (large sets check the first pages only). */
  current?: string | null;
  proposed: string | null;
  ok: boolean;
  error: string | null;
  /** The writer that carries this change, or null when none can. */
  writer: Transport | null;
  /** Why the change went to this writer rather than the first one, when it was handed on. */
  note?: string;
}

export interface FixPreviewGroup {
  writer: Transport;
  mode: WriteMode;
  /** "WordPress · example.com · through Rank Math", "GitHub · acme/site", "Cloudflare · example.com". */
  label: string;
  /** What approving does, in one sentence. */
  consequence: string;
  indexes: number[];
}

export interface FixPreview {
  /** Why nothing can be applied. Null when at least part of the change set may be applied. */
  blocked: string | null;
  groups: FixPreviewGroup[];
  rows: FixPreviewRow[];
}

export interface ChangeOutcome {
  index: number;
  ok: boolean;
  error: string | null;
  fixId: string | null;
  writer: Transport | null;
}

export interface ApplyOutcome {
  applied: number;
  failed: number;
  issueState: 'open' | 'fixed' | 'ignored' | null;
  results: ChangeOutcome[];
  /** A pull request being drafted for part of the change set. The panel follows it to the end. */
  pullRequest: { fixId: string; state: PullRequestState } | null;
  /** True when a live recheck is scheduled to confirm the fix. */
  verifying: boolean;
}

export type PullRequestState = 'drafting' | 'drafted' | 'open' | 'merged' | 'closed' | 'failed';

/** One pull request, as the panel and the fix card show it. */
export interface PullRequestView {
  fixId: string;
  state: PullRequestState;
  repo: string;
  branch: string | null;
  number: number | null;
  url: string | null;
  title: string | null;
  /** Unified diff, capped for display. */
  diff: string | null;
  files: { path: string; additions: number; deletions: number }[];
  checks: string | null;
  error: string | null;
  /** The preview deployment's verdict for the finding, when one ran. */
  preview: { url: string; verdict: 'passing' | 'failing' | 'unsettled'; checked: number } | null;
}

export interface RevertOutcome {
  reverted: number;
  results: { fixId: string; ok: boolean; conflict: boolean; error: string | null }[];
  issueState: 'open' | 'fixed' | 'ignored' | null;
}
