/**
 * Access: one key per capability, and a grant (agent, API key, MCP connection) is a list of keys.
 * Every operation declares exactly one key and `allows` alone decides. Tools are never granted
 * directly: a tool shows only what its grant reaches, and the pipeline re-checks every call. A new
 * integration adds a key here and its operations declare it; nothing else changes.
 */
import type { OpRisk } from './types';

export type AccessGroup = 'context' | 'ability' | 'app' | 'core';

export interface AccessKeyDef {
  key: string;
  group: AccessGroup;
  label: string;
  /** For the builder: what granting it lets an agent do, in a person's words. */
  description: string;
  /** The connection it needs (an integration provider id), when one is needed. */
  connection?: string;
}

/**
 * Listed as the builder shows them: `context` keys under Context (data the agent may read),
 * `ability` keys under Abilities, `app` keys under Apps. `core` is granted to everyone.
 */
export const ACCESS_KEYS = [
  { key: 'core', group: 'core', label: 'Basics', description: 'The workspace, its saved results and its jobs. Every agent has these.' },

  { key: 'ai_visibility', group: 'context', label: 'AI Visibility', description: 'How your brand shows up in AI answers: prompts, answers, citations, competitors, sentiment.' },
  { key: 'shopping', group: 'context', label: 'AI Shopping', description: 'Your products in AI shopping answers.' },
  { key: 'organic', group: 'context', label: 'Search Console', description: 'Your Google Search Console clicks, impressions and rankings.', connection: 'google_search_console' },
  { key: 'analytics', group: 'context', label: 'Analytics (GA4)', description: 'Your Google Analytics traffic and conversions.', connection: 'google_analytics' },
  { key: 'bing', group: 'context', label: 'Bing Webmaster Tools', description: 'Your Bing search performance.', connection: 'bing_webmaster_tools' },
  { key: 'ai_traffic', group: 'context', label: 'AI Traffic', description: 'AI crawlers and AI-referred visits to your site.' },
  { key: 'site_content', group: 'context', label: 'Your site', description: 'Your pages, sitemap and what each page covers.' },
  { key: 'site_health', group: 'context', label: 'Site Health', description: 'Audit findings for search engines and AI crawlers, and how to fix them.' },
  { key: 'brand_brain', group: 'context', label: 'Brand Brain', description: 'Your facts, voice, audience and priorities, to stay on brand.' },
  { key: 'content', group: 'context', label: 'Content', description: 'The Content board, content ideas and documents.' },
  { key: 'social', group: 'context', label: 'Social listening', description: 'Reddit threads and the keywords that find them.' },
  { key: 'backlinks', group: 'context', label: 'Backlinks', description: 'Link prospects and outreach.' },
  { key: 'grids', group: 'context', label: 'Grids', description: 'Your grids, their rows and columns.' },
  { key: 'agents', group: 'context', label: 'Agents', description: 'Agents, skills and schedules.' },

  { key: 'web', group: 'ability', label: 'Web Research', description: 'Search the web and read pages.' },
  { key: 'seo_research', group: 'ability', label: 'SEO & Competitor Research', description: 'Keyword ideas, backlinks, competitor gaps, and SERP checks. Powered by DataForSEO.' },
  { key: 'content_brief', group: 'ability', label: 'Content Optimization', description: 'Builds the brief a page needs to rank and scores drafts against it.' },
  { key: 'images', group: 'ability', label: 'Generate Images', description: 'Create on-brand images, matching covers to your reference cover images.' },
  { key: 'screenshots', group: 'ability', label: 'Capture Screenshots', description: 'Screenshot real pages and product UIs to use as images.' },
  { key: 'write_documents', group: 'ability', label: 'Write documents', description: 'Write and edit documents in Orchly.' },
  { key: 'publish', group: 'ability', label: 'Publish articles', description: 'Publish finished articles to your CMS.' },
  { key: 'site_fixes', group: 'ability', label: 'Fix the live site', description: 'Apply title, meta, schema and Site Health fixes to your live pages, and submit URLs to Bing.' },

  { key: 'slack', group: 'app', label: 'Slack', description: 'Read your Slack channels and threads, and send messages.', connection: 'slack' },
] as const satisfies readonly AccessKeyDef[];

export type AccessKey = (typeof ACCESS_KEYS)[number]['key'];

const DEFS = new Map<string, AccessKeyDef>(ACCESS_KEYS.map((k) => [k.key, k]));

export function accessKeyDef(key: string): AccessKeyDef | undefined {
  return DEFS.get(key);
}

/** A grant: access keys, `<context key>:write`, or '*' for everything (the Super Agent, a person). */
export type Grant = readonly string[];

export const FULL_GRANT: Grant = ['*'];

/** Whether a call of this risk is a change, which a context key allows only with `:write`. */
const isChange = (risk: OpRisk) => risk !== 'read' && risk !== 'internal';

/**
 * Whether `grant` allows an operation with this access key and risk. Context keys separate reading
 * from changing (`ai_visibility` vs `ai_visibility:write`); ability and app keys are one action each.
 */
export function allows(grant: Grant, key: string, risk: OpRisk): boolean {
  if (key === 'core' || grant.includes('*')) return true;
  const def = DEFS.get(key);
  if (!def) return false;
  if (def.group !== 'context') return grant.includes(key);
  return isChange(risk) ? grant.includes(`${key}:write`) : grant.includes(key) || grant.includes(`${key}:write`);
}

/** Drop unknown entries, so a stale grant can never name something that means nothing. */
export function cleanGrant(entries: readonly string[]): string[] {
  const out = new Set<string>();
  for (const e of entries) {
    if (e === '*') return ['*'];
    const [key, verb] = e.split(':');
    const def = DEFS.get(key);
    if (!def || def.group === 'core') continue;
    if (verb === undefined) out.add(key);
    else if (verb === 'write' && def.group === 'context') out.add(e);
  }
  return [...out].sort();
}

/*
 * The in-app tools that are not shared tools and not made from an operation, by the access they need
 * (base key; a change also needs `:write`). A shared tool's variants and an operation's tool declare
 * their own (OpDef.access). Agents' old tool lists
 * became their access through the same table (migration 20261021000100). Each entry leaves with its tool.
 */
const TOOL_ACCESS: Record<string, string[]> = {
  get_brand_brain: ['brand_brain'], remember: ['brand_brain:write'],
  web_search: ['web'], scrape_page: ['web'], score_content: ['content_brief'],
  generate_image: ['images'], capture_screenshot: ['screenshots'], save_document: ['write_documents'], edit_document: ['write_documents'],
  publish_content: ['publish'], apply_page_fix: ['site_fixes'], apply_fix: ['site_fixes'], submit_to_bing: ['site_fixes'], send_slack_message: ['slack'], list_slack_channels: ['slack'], read_slack_channel: ['slack'], read_slack_thread: ['slack'],
  set_site_stack: ['site_health:write'],
};

/** The access key an in-app tool needs. A tool not listed is part of every agent (`core`). */
export function toolAccess(toolKey: string): string {
  return TOOL_ACCESS[toolKey]?.[0]?.split(':')[0] ?? 'core';
}

/** Every tool key with an access entry, for its test. */
export const TOOLS_WITH_ACCESS = Object.keys(TOOL_ACCESS);

const CONTEXT_KEYS = ACCESS_KEYS.filter((k) => k.group === 'context').map((k) => k.key);
const CONTENT_KEYS = ['content', 'brand_brain', 'ai_visibility', 'grids'];

/** An API key's scopes as a grant. The scope strings stay valid forever; this is their meaning now. */
export function grantFromScopes(scopes: readonly string[]): string[] {
  if (scopes.includes('*')) return ['*'];
  const out: string[] = [];
  if (scopes.includes('analytics:read')) out.push(...CONTEXT_KEYS);
  if (scopes.includes('content:read')) out.push(...CONTENT_KEYS);
  if (scopes.includes('content:write')) out.push(...CONTENT_KEYS.map((k) => `${k}:write`), 'write_documents');
  if (scopes.includes('tasks:read')) out.push('content', 'agents');
  if (scopes.includes('tasks:write')) out.push('content:write', 'agents:write');
  if (scopes.includes('credits:spend')) out.push('seo_research', 'content_brief', 'web');
  return cleanGrant(out);
}
