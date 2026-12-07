/**
 * The shared tools of the community edition (define.ts). Paid features add variants to these and
 * register their own tools from ee/ (extendTool, sharedTools). A tool listed here is served from
 * this one definition on every surface.
 */
import { createRegistry } from '@/lib/edition/registry';
import { defineSharedTool, extendSharedTool, type SharedTool, type Variant } from './define';
import { exportResultOp, listResultsOp, queryResultOp, readResultOp } from '@/lib/ops/results';
import { savedResultsAvailable } from '@/lib/results/availability';
import { METRIC_SOURCES } from '@/lib/ops/metrics';
import { listBrainFilesOp, readBrainFileOp } from '@/lib/ops/brain';
import { inspectPageOp, listPagesOp, listSitemapOp } from '@/lib/ops/records/pages';
import { inspectAnswerOp, listAnswersOp } from '@/lib/ops/records/answers';
import { searchSiteOp } from '@/lib/ops/search';
import {
  discoverCompetitorsOp, listCompetitorsOp, listPromptsOp, listTagsOp, listTopicsOp,
  addPromptsOp, updatePromptsOp, deletePromptsOp, createTopicOp, updateTopicOp, deleteTopicsOp,
  createTagOp, updateTagOp, deleteTagOp, tagPromptsOp, addCompetitorsOp, updateCompetitorOp, removeCompetitorsOp,
} from '@/lib/ops/tracking';
import { addBrainFileOp, addToBrandBrainOp, removeBrainFilesOp, removeFromBrandBrainOp, updateBrandBrainOp } from '@/lib/ops/brain';
import { updateBrandProfileOp } from '@/lib/ops/brand';
import type { OpDef } from '@/lib/ops/types';
import { brandContextOp, siteBaselineOp, workspaceContextOp } from '@/lib/ops/context';
import { getBrandBrainOp } from '@/lib/ops/brain';
import { inspectProductOp, listProductsOp } from '@/lib/ops/records/shopping';
import { searchBrandBrainOp } from '@/lib/ops/brain';

export const getResults = defineSharedTool({
  name: 'get_results',
  title: 'Saved results',
  description:
    'Work on answers that were too big for one reply. A read that returns more rows than fit says so with `saved.result_id`; ' +
    'this tool explores that whole answer on Orchly\'s side: SQL over it, a page of it, or a download link.',
  key: 'view',
  variants: [
    { values: ['query'], describe: 'One DuckDB SELECT over saved results (tables are result ids, joins work); the output is saved as a new result.', op: queryResultOp },
    { values: ['read'], describe: 'A page of one result, optionally sorted or narrowed to some columns.', op: readResultOp },
    { values: ['export'], describe: 'A CSV, JSON Lines or Parquet download link for a whole result, valid 6 hours.', op: exportResultOp },
    { values: ['list'], describe: 'The results this conversation or key can use, with what made each.', op: listResultsOp },
  ],
});

export const queryMetrics = defineSharedTool({
  name: 'query_metrics',
  title: 'Metrics',
  description:
    'Analytics from one source per call. Name every view the answer needs in `views`; they come back together, never sweep every view. ' +
    '`summary` holds the period\'s true totals with their change vs the previous window: quote it, never a sum of rows. ' +
    (savedResultsAvailable
      ? 'Rows past what a reply holds are saved (`saved`, explore with get_results).'
      : 'Rows past what a reply holds are left out with a note: narrow the question for the rest.'),
  key: 'source',
  variants: METRIC_SOURCES.map((s) => ({ values: [s.value], describe: s.describe, op: s.op })),
});

export const listRecords = defineSharedTool({
  name: 'list_records',
  title: 'Records',
  description:
    'The workspace\'s things, one kind per call: `rows` (`limit`, default 25) and `next_cursor` (pass it back as `cursor`, every other field the same). ' +
    'Filter with the kind\'s own fields rather than paging through everything. Rows past what a reply holds are saved (`saved`, explore with get_results).',
  key: 'kind',
  variants: [
    { values: ['pages'], describe: 'The site\'s pages with every source\'s numbers side by side (Page 360).', op: listPagesOp },
    { values: ['sitemap'], describe: 'URLs in the site\'s sitemap.', op: listSitemapOp },
    { values: ['answers'], describe: 'AI answers collected for tracked prompts.', op: listAnswersOp },
    { values: ['brain_files'], describe: 'Files and links in Brand Brain.', op: listBrainFilesOp },
    { values: ['prompts'], describe: 'Tracked prompts.', op: listPromptsOp },
    { values: ['topics'], describe: 'Prompt topics.', op: listTopicsOp },
    { values: ['tags'], describe: 'Prompt tags.', op: listTagsOp },
    { values: ['competitors'], describe: 'Tracked competitors.', op: listCompetitorsOp },
    { values: ['competitor_suggestions'], describe: 'Brands AI answers name that are not tracked yet.', op: discoverCompetitorsOp },
    { values: ['products'], describe: 'Products in AI shopping answers.', op: listProductsOp },
  ],
});

export const inspect = defineSharedTool({
  name: 'inspect',
  title: 'Inspect',
  description: 'One thing in full, by the id (or URL, or name) a list gave you.',
  key: 'kind',
  variants: [
    { values: ['page'], describe: 'One page of the site in depth, by URL.', op: inspectPageOp },
    { values: ['answer'], describe: 'One AI answer in full.', op: inspectAnswerOp },
    { values: ['brain_file'], describe: 'One Brand Brain file\'s text, a page at a time.', op: readBrainFileOp },
    { values: ['product'], describe: 'One shopping product with the answers that named it.', op: inspectProductOp },
  ],
});

export const search = defineSharedTool({
  name: 'search',
  title: 'Search',
  description: 'Find by meaning, one kind per call, best match first. To find a record by its words, use list_records with that kind\'s `search` or `contains`.',
  key: 'kind',
  variants: [
    { values: ['site'], describe: 'The site\'s own pages.', op: searchSiteOp },
    { values: ['brand_brain'], describe: 'Brand Brain items and file text.', op: searchBrandBrainOp },
  ],
});

/*
 * Changes, one tool per area. Each action keeps the name the operation always had (add_prompts,
 * approve_board_items), so instructions, the chat's cards and people's habits carry over, and each
 * call is approved for what that action does (toolset/agent.ts riskFor), not the tool's worst.
 */
export const actions = (ops: OpDef[], mcpOnly: OpDef[] = []): Variant[] => [
  ...ops.map((op) => ({ values: [op.name], describe: op.title, op })),
  ...mcpOnly.map((op) => ({ values: [op.name], describe: op.title, op, surfaces: ['mcp' as const] })),
];

export const manageTracking = defineSharedTool({
  name: 'manage_tracking',
  title: 'Manage tracking',
  description: 'Change what the workspace tracks: AI visibility prompts, topics and tags, competitors. Read it first with list_records. Adding counts against plan limits.',
  key: 'action',
  variants: actions([
    addPromptsOp, updatePromptsOp, deletePromptsOp, createTopicOp, updateTopicOp, deleteTopicsOp,
    createTagOp, updateTagOp, deleteTagOp, tagPromptsOp, addCompetitorsOp, updateCompetitorOp, removeCompetitorsOp,
  ]),
});

const manageBrandBrain = defineSharedTool({
  name: 'manage_brand_brain',
  title: 'Manage Brand Brain',
  description: 'Change what agents know about the business: add, change or remove facts and guidelines, add or remove files and links, edit the brand profile.',
  key: 'action',
  variants: actions([addToBrandBrainOp, updateBrandBrainOp, removeFromBrandBrainOp, addBrainFileOp, removeBrainFilesOp, updateBrandProfileOp]),
});

/*
 * Where an outside client starts: it knows nothing about the workspace. In the app every agent
 * already starts with the Brand Brain block in its prompt, and the headline is get_site_baseline.
 */
const getContext = defineSharedTool({
  name: 'get_context',
  title: 'Workspace context',
  description: 'Start here: the workspace, the business as Orchly\'s agents know it, and the headline numbers. Call view workspace and brand before anything else.',
  key: 'view',
  surfaces: ['mcp'],
  variants: [
    { values: ['workspace'], describe: 'Brand, competitors, connections, tracking, Site Health, plan and credits.', op: workspaceContextOp },
    { values: ['brand'], describe: 'The Brand Brain, the same text Orchly\'s agents start with.', op: brandContextOp },
    { values: ['brand_section'], describe: 'One Brand Brain section in full, with item ids.', op: getBrandBrainOp },
    { values: ['headline'], describe: 'Search Console, GA4, AI visibility and site size in one call.', op: siteBaselineOp },
  ],
});

/** Every shared tool: the community edition's, plus any registered from ee/. */
export const sharedTools = createRegistry<SharedTool>();
sharedTools.register(getContext, queryMetrics, listRecords, inspect, search, manageTracking, manageBrandBrain);
if (savedResultsAvailable) sharedTools.register(getResults);

let extensions = 0;

/** Add variants to a shared tool (from ee/). */
export function extendTool(t: SharedTool, variants: Variant[]): void {
  if (extendSharedTool(t, variants)) extensions++;
}

/** Changes whenever a tool or a variant is added, so derived tool lists can be cached until then. */
export function toolsetVersion(): string {
  return `${sharedTools.version()}:${extensions}`;
}
