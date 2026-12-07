// Public-API scopes: coarse grants per family of resources. Shared by key creation, the pipeline's
// checks and the Settings UI. Add scopes; never rename one (keys in the wild hold these strings).

export const API_SCOPES = [
  'analytics:read',
  'content:read',
  'content:write',
  'tasks:read',
  'tasks:write',
  'credits:spend',
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

export const SCOPE_LABELS: Record<ApiScope, string> = {
  'analytics:read': 'Read analytics (AI visibility, perception, citations, shopping, AI traffic, GSC, GA4, ranks, Site Health, pages)',
  'content:read': 'Read content (documents, prompts, topics, tags, keywords, brands, Brand Brain, content ideas)',
  'content:write': 'Manage content (documents, prompts, topics, tags, keywords, competitors, Brand Brain)',
  'tasks:read': 'Read the content board, agents and runs',
  'tasks:write': 'Add to the content board, start and approve agent runs',
  'credits:spend': 'Spend credits on research (keyword research, backlinks, SERP snapshots, content briefs)',
};

export function isValidScope(s: string): s is ApiScope {
  return (API_SCOPES as readonly string[]).includes(s);
}
