/**
 * Site Health — the check contract.
 *
 * The single most important property of this design: **a check never touches the network and never
 * touches a DOM.** It is a pure function over a PageSnapshot that the crawl worker already
 * extracted. That is what makes §18's promise true — adding a check is cheap, because it can be
 * re-run against a stored crawl without re-fetching 96,000 pages.
 *
 * Page360 got this wrong: its checks held a live cheerio handle plus a Supabase client, so every
 * new check meant a new crawl. The split here is two-phase:
 *
 *   crawl worker   fetch raw + rendered  →  extract()  →  PageSnapshot   (once, expensive)
 *   check engine   PageSnapshot          →  runChecks() →  failed[] + values   (cheap, repeatable)
 *
 * Everything a check reads must therefore be IN the snapshot. Where a check needs a comparison it
 * cannot make alone (is this title unique across the site, is this URL orphaned), the site-level
 * facts arrive in SiteContext, which the pipeline builds once per crawl.
 */

import type { EvidenceKey } from './evidence/types';

// Taxonomy

/** The six scored pillars plus the unscored Monitoring group. Matches §19 exactly. */
export type Pillar =
  | 'Reachable'
  | 'Readable'
  | 'Understandable'
  | 'Experience'
  | 'Trusted'
  | 'Answer-fit'
  | 'Monitoring';

/** S = classic search (incl. AI Overviews, same index) · A = AI answers · B = both. */
type Surface = 'S' | 'A' | 'B';

/**
 * How much we can trust the verdict, and therefore whether it may move a score.
 * Only `deterministic` gates a pillar score (§13.1). The rest inform impact and evidence.
 */
type Tier = 'deterministic' | 'third-party' | 'modelled' | 'observed';

/**
 * What the fix touches. The transport is chosen at apply time from what the customer connected.
 *
 * `template` here is a FILE: a theme or component that emits the markup, so the change is a code
 * edit or a pull request rather than a per-row write. It has nothing to do with grouping findings,
 * which is done by check alone (see issueSignature). The two were separate concepts wearing one
 * word, and only the grouping one was wrong.
 */
import type { FixChangeType } from '@/lib/site-fix/vocabulary';
import type { FetchFacts, PageSignals, PageSnapshot, SiteContext } from './page-snapshot';
export type { FetchFacts, PageSignals, PageSnapshot, SiteContext } from './page-snapshot';

export type FixKind =
  | 'directive'
  | 'metadata'
  | 'redirect'
  | 'schema'
  | 'template'
  | 'content'
  | 'config'
  | 'feed'
  | 'architecture'
  | 'offsite'
  /** Measured and reported, never a defect. Nothing to fix. */
  | 'none';

/**
 * What a finding is about, which decides how reach is reported (§11.8). Without this, "sameAs is
 * missing" and "the edge blocks every crawler" both read as "96,412 URLs affected" and they are
 * not remotely the same finding.
 */
type CheckScope = 'page' | 'site';

/**
 * Where a bound verification metric is re-measured from (§20.5).
 *
 * There is no shape for CDN fetch logs: Orchly does not ingest them, so no check can be verified
 * from them.
 */
type MetricShape = 'crawl' | 'gsc' | 'citation';

// Results

/** Measured numbers behind a failure. Land in audit_url_snapshots.check_values, keyed by check id. */
export type CheckValues = Record<string, string | number | boolean | null>;

export type CheckResult =
  | { status: 'pass' }
  /**
   * Not applicable, and deliberately distinct from pass: an NA must not count in the denominator
   * when a pillar is scored. Firing "Product markup missing price" on a blog post is the noise
   * this prevents.
   */
  | { status: 'na'; reason: string }
  /**
   * `group` splits one check's failures into separate issues when the reason changes the fix:
   * Google's "unknown to Google" and "crawled, not indexed" are both R-069, and two different jobs.
   * The issue is keyed `${checkId}:${group}`. Most checks never set it: one check, one issue.
   */
  | { status: 'fail'; values?: CheckValues; group?: string };

export const pass = (): CheckResult => ({ status: 'pass' });
export const na = (reason: string): CheckResult => ({ status: 'na', reason });
export const fail = (values?: CheckValues, opts: { group?: string } = {}): CheckResult => ({
  status: 'fail', values, ...(opts.group ? { group: opts.group.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) } : {}),
});

// The check definition

interface CheckDefBase {
  /** Never changes, never reused after a cut. §19.1's numbering rule. */
  id: string;
  pillar: Pillar;
  category: string;
  /**
   * Defect-state naming: name what is wrong from the page's point of view, subject first, plain
   * words. "Canonical points to a 4XX page", never "Canonical resolution check".
   */
  name: string;
  /**
   * What failing this actually costs, in ONE sentence, in the reader's terms rather than the
   * crawler's. "Crawlers that do not run JavaScript see an empty page", not "raw/rendered parity
   * below 0.4".
   *
   * Authored here rather than generated on demand, for three reasons. A model call per drawer open
   * costs money to say the same thing every time; the wording would drift between two people
   * looking at the same finding; and SEO advice is exactly the genre a model will produce
   * confidently and wrongly. Written once, reviewed once, and it sits beside the code that decides
   * when the sentence is shown, so changing the threshold and changing the claim is one edit.
   *
   * Say it is small when it is small. A check that fires on a missing favicon does not get a
   * sentence implying lost revenue.
   */
  why: string;
  /**
   * What to change, in ONE sentence, concrete enough to act on without opening a guide. Names the
   * thing to edit, not the outcome to want: "add a self-referencing canonical with the absolute
   * URL", never "improve canonicalisation".
   */
  fix: string;
  surface: Surface;
  scope: CheckScope;
  tier: Tier;
  severity: 'critical' | 'warning' | 'observation';
  fixKind: FixKind;
  /**
   * The changes that fix this check, in the writer's own vocabulary (fix-types.ts). Empty means no
   * writer we have can make the fix, whatever is connected: it is written up for a person.
   *
   * Declared per check because the kind cannot answer it. "Multiple title tags" is metadata, and
   * setting a title does not remove the second tag a theme prints; "Images missing width and
   * height" is template, and no field sets an attribute on an img; routing by kind would offer to
   * apply both. A platform carries a check when its writer supports every
   * change listed here (remediation.ts).
   */
  fixedBy: readonly FixChangeType[];
  /**
   * Evidence sources the check reads (evidence/types.ts): Search Console, Bing, AI crawler logs,
   * the backlink index, the TLS handshake. The engine returns N/A with the source's reason when one
   * is missing, so a check never runs on evidence it was not given and never fails for want of it.
   */
  needs?: readonly EvidenceKey[];
  /**
   * Whether this check still applies when the response was not a 200.
   *
   * Default false, and the default is the important half. A site returning a Cloudflare 522 serves
   * an error page carrying `noindex`, no favicon, no compression and no schema — and auditing THAT
   * produces a pile of confident findings about markup the customer never wrote. Only checks about
   * the response itself (status, redirects, timeouts) opt in.
   */
  runsOnError?: boolean;

  /**
   * Failing this check means the thing its pillar MEASURES is absent, so nothing else in the pillar
   * can compensate and the unit scores zero for it.
   *
   * §7.1's "upstream gates downstream" applied inside a pillar as well as between them. Without it,
   * a page with no content at all without JavaScript scored 79 on Readable, because the fourteen
   * checks that cannot apply to a page with no content were all counted as passes. Use sparingly:
   * three checks carry it today.
   */
  gating?: boolean;

  /**
   * The metric this check's fix is bound to, and where it is re-measured from (§20.5). A check
   * with no nameable metric ships at autonomy tier 0 and reports only, because a fix nobody can
   * verify is a fix nobody should let an agent apply. `null` is allowed but must be deliberate.
   */
  metric: { key: string; label: string; shape: MetricShape } | null;

  /**
   * The answer depends on OTHER pages: duplicate counts, the link graph, or the previous crawl.
   *
   * Re-checking a handful of URLs live (site-health/live.ts) cannot settle these, because a
   * duplicate title with nothing else fetched looks unique and every page looks like an orphan. Live
   * re-checks report them as needing a full crawl instead of calling them fixed.
   */
  crossPage?: boolean;
}

/**
 * `scope` and `input` are different questions and conflating them is a real bug.
 *
 *   scope = how reach is REPORTED. A missing favicon affects the whole property, so reporting it
 *           as 96,412 URLs affected would inflate the reach term and rank it above things that
 *           genuinely touch every page (§11.8).
 *   input = what the check READS. The favicon is a `<link rel=icon>` in the head of a page, so it
 *           runs against a snapshot even though it is reported once.
 *
 * Most site-scoped checks also take site input (robots.txt, the sitemap). Some do not.
 */
interface PageCheckDef extends CheckDefBase {
  input: 'page';
  run: (snapshot: PageSnapshot, ctx: SiteContext) => CheckResult;
}

/** Runs once per crawl against the site facts, not once per URL. */
export interface SiteCheckDef extends CheckDefBase {
  input: 'site';
  scope: 'site';
  run: (ctx: SiteContext) => CheckResult;
}

export type CheckDef = PageCheckDef;
export type AnyCheckDef = PageCheckDef | SiteCheckDef;

export const isSiteInput = (c: AnyCheckDef): c is SiteCheckDef => c.input === 'site';

/**
 * The Site Health agent, as every Fix button needs it.
 *
 * The portrait travels with the id on purpose: a finding's call to action is the agent, by face and
 * name, rather than a chip naming the route ("Written up", "Connect to fix"). What happens to a
 * finding is the agent's answer, not the row's, and the route is explained in the drawer where
 * there is room for a sentence.
 */
export interface FixAgent {
  id: string;
  slug: string | null;
  name: string | null;
  icon: string | null;
  icon_theme: string | null;
}

/**
 * Priority: where a finding sits on THIS site's list, derived from its impact score.
 *
 * WHY IT IS DERIVED RATHER THAN STORED
 *
 * The check's own severity is already inside the impact score as a multiplier (crit 1.0, warn 0.6,
 * info 0.25). Showing it next to the score would print an input beside its result as if they were
 * independent verdicts, and they would disagree: a "Low" finding on 189 of 280 pages can outrank a
 * "Medium" one because it sits earlier in the funnel and is measured rather than modelled.
 *
 * So there is one ranking: the badge is the score, banded, and cannot contradict it. The check's severity keeps its real job as one input to impact.
 *
 * WHY THE BANDS ARE RELATIVE
 *
 * Impact is reach x funnel-stage x evidence, and reach is a share of the crawl. That makes the raw
 * number incomparable BETWEEN sites: a defect on a 280-page site scores 11 where the same defect
 * on 40,000 pages scores 1. Fixed thresholds would label one site's whole list High and
 * another's whole list Low. Banding against the top finding in the same crawl asks the question the
 * worklist actually answers, which is "what do I do first HERE".
 */
export type ImpactBand = 'high' | 'medium' | 'low';

export function impactBand(impact: number | null, maxImpact: number): ImpactBand {
  if (maxImpact <= 0) return 'low';
  const share = (impact ?? 0) / maxImpact;
  if (share >= 0.6) return 'high';
  if (share >= 0.25) return 'medium';
  return 'low';
}

/** The top impact in a list, for banding the rest against. */
export const maxImpactOf = (issues: { impact: number | null }[]): number =>
  issues.reduce((m, i) => Math.max(m, i.impact ?? 0), 0);

/** One page's scores, weighted like the crawl's (score.ts). A pillar absent from `pillars` did not apply. */
export interface PageScores {
  search: number;
  ai: number;
  pillars: Partial<Record<Exclude<Pillar, 'Monitoring'>, number>>;
}

/**
 * What a URL answered in this crawl, keyed by `normaliseUrl` (so `/a` and `/a/` share an entry).
 * Read it through `statusAt` in targets.ts, never with a bare `get`: only that tells a redirecting
 * `/a` from the `/a/` it lands on.
 */
export interface PageStatus {
  statusCode: number;
  redirectHops: number;
  indexable: boolean;
  /** Where a redirect landed, as `exactUrlKey`. Null when it did not redirect or it is not known. */
  landing?: string | null;
  /** The exact address that was fetched, when this entry is a crawled page. */
  exact?: string | null;
}
