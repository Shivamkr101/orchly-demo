/**
 * Site Health's LLM content pass: ONE model call per content page answers every modelled check, so
 * a twenty-sixth judgment check is another field in the same response, not 4,000 more calls. Calls
 * are skipped when the page's main-content fingerprint matches the last crawl (~10% of pages change
 * in a week), and the cache key includes RUBRIC_VERSION so changed questions never reuse old answers.
 */
import { generateText, Output } from 'ai';
import { z } from 'zod';
import { gatewayOptions } from '@/lib/ai/gateway';
import { languageModel } from '@/lib/ai/models';
import { recordModelUsage } from '@/lib/services/ai-usage-logger';
import type { PageSnapshot } from './types';
import { RUBRIC_VERSION } from './snapshot';
import { log } from '@/lib/log';
import type { Db } from '@/lib/supabase/db';

/**
 * Bump RUBRIC_VERSION (in snapshot.ts, where the content hash is taken) when the questions, the
 * schema or the input the model sees change. It is part of the cache key, so bumping re-analyses
 * the fleet on its next crawl: expensive, correct, and something to do deliberately rather than
 * discover two quarters later when the answers no longer match the questions. Re-exported so there
 * is one value, not two that drift.
 */

/**
 * Classification and extraction against a fixed rubric, not open reasoning. The cheapest capable
 * tier is the right default and a larger model would cost several times more for work this shaped.
 */
const MODEL = process.env.SITE_HEALTH_CONTENT_MODEL ?? 'anthropic/claude-haiku-4.5';

/** Truncated deliberately: the judgments are all about the opening and the shape of the page. */
const MAX_CONTENT_CHARS = 12_000;

export const ContentAnalysis = z.object({
  // Answer-fit
  answersInFirst60Words: z.boolean().describe('Does the opening directly answer the question the page is about, within roughly the first 60 words?'),
  headingIsQuestionForm: z.boolean().describe('Is the main heading phrased as the question a reader would ask?'),
  passageStandsAlone: z.boolean().describe('Could the opening passage be quoted on its own and still make sense without the rest of the page?'),
  queryIntent: z.enum(['informational', 'comparative', 'procedural', 'transactional', 'unclear'])
    .describe('What kind of question this page is trying to answer.'),
  hasComparisonTable: z.boolean().describe('Does the page contain a comparison table or an equivalent structured comparison?'),
  hasSteps: z.boolean().describe('Does the page contain ordered steps or an equivalent procedure?'),
  answersADifferentQuestion: z.boolean().describe('Does the body answer a materially different question than the title and heading promise?'),
  quotableSentences: z.number().int().describe('How many self-contained, factual sentences could be quoted verbatim as an answer.'),
  statisticsCount: z.number().int().describe('How many concrete figures the content states: percentages, counts, amounts, prices, measurements, or a date a measurement was taken. Not version numbers, phone numbers, bare publication dates or numbered headings.'),
  unsourcedClaims: z.array(z.string()).describe('Load-bearing factual claims stated without a source. Up to 5, verbatim.'),
  missingSubtopics: z.array(z.string()).describe('Sub-topics a reader asking this question would expect and the page does not cover. Up to 5.'),

  // Trusted
  showsFirstHandEvidence: z.boolean().describe('Does the page show first-hand testing, original data or original imagery, rather than only summarising others?'),
  hasReviewOrTestDate: z.boolean().describe('If the page is a review, comparison or "best of", does it state when it was tested or last reviewed?'),
  isTimeSensitive: z.boolean().describe('Would this page be misleading if it were two years out of date?'),
  salientEntities: z.array(z.string()).describe('The most important named people, organisations, products or places on the page. Up to 8.'),
  unresolvableEntities: z.array(z.string()).describe('Of those, the ones the page names without linking, defining or marking up, so a machine could not resolve them. Up to 5.'),
  looksTemplated: z.boolean().describe('Does this read as one of many near-identical pages generated from a template with a value swapped?'),

  // Understandable
  titleMatchesContent: z.boolean().describe('Does the title describe what the page actually contains?'),
  headingsDescribeSections: z.boolean().describe('Does each heading describe the section beneath it, rather than being decorative?'),
  headingMatchesQuestion: z.boolean().describe('Does the main heading match the question the content answers?'),
  faqMarkupQualifies: z.boolean().nullable().describe('If the page declares FAQ or HowTo markup, does the visible content genuinely qualify? null when it declares none.'),
  schemaContradictsContent: z.boolean().nullable().describe('Does the structured data state something the visible page contradicts? null when there is no structured data.'),

  // Reachable
  isSoftError: z.boolean().describe('Is this an error, "not found" or empty-state page being served with a success status?'),
});

export type ContentAnalysis = z.infer<typeof ContentAnalysis>;

const SYSTEM = `You audit web pages for how well a search engine or an AI answer engine could use them.

You are given one page's main content as light markdown, already stripped of navigation and
boilerplate. Headings keep their level ("#" is the H1, "##" an H2), every list item, ordered or not,
starts with "- ", and a table arrives flattened: one cell per paragraph, in row order, so a run of
short parallel paragraphs is usually a table. The H1 is also given on its own line above the content.
Answer every field from what is actually on the page. Never infer from the URL or from what a page
of this kind usually contains.

Judge the page as it is, not as it could be. "Could a model quote this?" is a question about the
sentences present, not about the topic's potential.

When a field does not apply, use null where the schema allows it rather than guessing. A confident
wrong answer is worse than an absent one, because a wrong answer becomes a finding on somebody's
worklist and an absent one does not.`;

export interface AnalyseInput {
  supabase: Db;
  workspaceId: string;
  organizationId: string;
  url: string;
  title: string | null;
  /** The page's H1, given explicitly so the heading checks do not depend on finding it in the text. */
  h1?: string | null;
  /** Main content as light markdown (headings, list items). Preferred: flat text has lost every
   *  table, list and heading the structure checks (Q-002, Q-004, Q-005) are asked about. */
  mainMarkdown?: string;
  /** Flat main content. The fallback for a caller that has no markdown. */
  mainContent: string;
}

/**
 * One page. The caller batches; this deliberately does not, so a failure is scoped to one URL and
 * the crawl continues without it.
 */
export async function analyseContent(input: AnalyseInput): Promise<ContentAnalysis | null> {
  // The cap applies to what is actually sent, so it is taken after choosing markdown over flat text.
  const content = (input.mainMarkdown || input.mainContent).slice(0, MAX_CONTENT_CHARS);
  // Below this there is nothing to judge, and asking anyway produces confident answers about an
  // empty page that then become findings. Markdown markers are not words.
  if (content.replace(/^(#{1,6}|-) /gm, '').trim().split(/\s+/).length < 40) return null;

  try {
    const result = await generateText({
      model: languageModel(MODEL),
      providerOptions: gatewayOptions({ feature: 'site-health', workspaceId: input.workspaceId }),
      output: Output.object({ schema: ContentAnalysis }),
      instructions: SYSTEM,
      prompt: `URL: ${input.url}\nTitle: ${input.title ?? '(none)'}\nH1: ${input.h1 ?? '(none)'}\n\n---\n${content}`,
    });

    // Awaited, not fire-and-forget: on a serverless runtime a floating promise is routinely killed
    // when the function returns, and an unrecorded call is a real charge nobody accounted for.
    await recordModelUsage(input.supabase, result, {
      workspace_id: input.workspaceId,
      organization_id: input.organizationId,
      feature: 'site-health',
      action_type: 'content-pass',
      model: MODEL,
      request_metadata: { url: input.url, rubric: RUBRIC_VERSION },
    });

    return result.output;
  } catch (err) {
    // A failed analysis is not a finding about the page. The modelled checks return not-applicable
    // for this URL, which is the honest outcome: we did not manage to look.
    // The SDK wraps a schema mismatch as "Failed to process successful response", which says
    // nothing. The cause and the raw text are what actually identify the problem.
    const e = err as { message?: string; cause?: unknown; text?: string };
    void log.error('Site Health content analysis failed', err, {
      url: input.url,
      cause: e.cause instanceof Error ? e.cause.message : e.cause,
      text: typeof e.text === 'string' ? e.text.slice(0, 400) : undefined,
    });
    return null;
  }
}

export interface GateDecision {
  /** URLs needing a fresh call. */
  analyse: PageSnapshot[];
  /** urlHash → the previous crawl's analysis, carried forward unchanged. */
  reuse: Map<string, ContentAnalysis>;
  skipped: number;
}

/**
 * The content-hash gate.
 *
 * `previous` maps urlHash to the last crawl's (contentHash, analysis). A page whose content hash is
 * unchanged reuses its answers; anything else is analysed. The hash already includes the rubric
 * version, so a rubric change invalidates every entry without any special handling here.
 */
export function applyContentGate(
  snapshots: PageSnapshot[],
  previous: Map<string, { contentHash: string; analysis: ContentAnalysis }>,
): GateDecision {
  const analyse: PageSnapshot[] = [];
  const reuse = new Map<string, ContentAnalysis>();

  for (const s of snapshots) {
    // Only content-bearing HTML is worth a model call. A listing page or a PDF has no prose to
    // judge, and asking about one produces answers that are noise.
    if (!s.contentType.includes('html')) continue;
    const words = s.rendered?.mainWordCount ?? s.raw.mainWordCount;
    if (words < 40) continue;

    const prior = previous.get(s.urlHash);
    if (prior && prior.contentHash === s.contentHash) {
      reuse.set(s.urlHash, prior.analysis);
    } else {
      analyse.push(s);
    }
  }

  return { analyse, reuse, skipped: reuse.size };
}
