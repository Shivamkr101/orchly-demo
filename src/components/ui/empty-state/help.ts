import type { ArtKey } from './art'

/*
 * The help articles an empty state can offer, defined once.
 *
 * Every "Learn more" link in the app resolves through this registry, so a slug that moves is
 * corrected here and nowhere else. Slugs match the published help centre
 * (orchly.ai/help/<slug>/); nothing here is invented.
 *
 * One line per article, not a title and a subtitle under it. The reader is deciding whether to
 * leave the page for a browser tab, and two lines of chrome for that decision is more furniture
 * than the decision deserves.
 *
 * That one line has to survive alone, so it names the article the way the help centre would: "How
 * to set up AI traffic tracking", not "Tracking" or "The script that records visits". A reader
 * glancing at it should know what they are about to read. Keep it under the length the test
 * enforces so it never wraps.
 *
 * `art` picks the drawing beside it, from the same set the illustrations come from (see art.tsx).
 */

export interface HelpArticle {
  slug: string
  /** The single line the reader sees. Sentence case, no full stop: it is a label, not a sentence. */
  label: string
  art: ArtKey
}

const article = (slug: string, label: string, art: ArtKey = 'cap'): HelpArticle => ({ slug, label, art })

export const HELP_ARTICLES = {
  whatIsOrchly: article('what-is-orchly', 'What Orchly does and how it works', 'cap'),
  quickStart: article('quick-start-guide', 'How to set Orchly up quickly', 'checklist'),
  setUpBrand: article('set-up-brand-profile', 'How to set up your brand profile', 'checklist'),
  inviteTeam: article('invite-your-team', 'How to invite your team', 'people'),
  missionControl: article('mission-control-overview', 'How Mission Control tracks work', 'cap'),

  aiVisibility: article('track-ai-visibility', 'How AI visibility is measured', 'trend'),
  aiPrompts: article('track-ai-prompts', 'How to choose the prompts to track', 'checklist'),
  aiCitations: article('track-ai-citations', 'How AI answers cite their sources', 'link'),
  competitors: article('compare-competitor-ai-visibility', 'How to compare competitors', 'trophy'),
  sentiment: article('analyze-ai-sentiment', 'How AI sentiment is scored', 'smile'),
  queryFanout: article('understand-query-fan-out', 'How query fan-out works', 'search'),
  shopping: article('track-shopping-visibility', 'How shopping visibility is tracked', 'bag'),

  organic: article('organic-search-dashboard', 'How to read Search Console data', 'chart'),
  topicClusters: article('seo-topic-clusters', 'How to set up topic clusters', 'layers'),
  contentGroups: article('set-up-content-groups', 'How to set up content groups', 'folder'),
  brandedKeywords: article('branded-vs-non-branded-keywords', 'How branded keywords are split out', 'tag'),
  indexing: article('check-if-page-indexed-by-google', 'How to check if Google has a page', 'search'),
  rankTracking: article('track-keyword-rankings', 'How keyword rank tracking works', 'trend'),
  addKeywords: article('add-and-manage-keywords', 'How to add and manage keywords', 'checklist'),

  reddit: article('track-reddit-mentions', 'How to track Reddit mentions', 'chat'),
  aiTraffic: article('track-ai-traffic', 'How AI traffic tracking works', 'chart'),
  connectCms: article('connect-cms-for-ai-traffic', 'How to set up AI traffic tracking', 'plug'),
  trafficLogs: article('read-ai-traffic-and-audit-logs', 'How to read the AI traffic log', 'document'),
  sitePages: article('monitor-website-pages', 'What Orchly checks on your pages', 'checklist'),

  whatAreAgents: article('what-are-orchly-agents', 'What Orchly agents can do for you', 'cap'),
  buildAgent: article('build-your-first-agent', 'How to build your first agent', 'spark'),
  agentTools: article('agent-abilities-and-tools', 'How agent abilities and tools work', 'checklist'),
  agentSchedules: article('agent-triggers-and-schedules', 'How to schedule and trigger agents', 'clock'),
  publishOutput: article('publish-agent-output', 'How to publish agent output', 'plug'),
  whatAreSkills: article('what-are-skills', 'What skills are and when to use', 'cap'),
  createSkill: article('create-a-custom-skill', 'How to create a custom skill', 'document'),
  chatWithAgent: article('chat-with-your-agent', 'How to chat with your agent', 'chat'),

  brandProfile: article('brand-profile', 'What goes in your brand profile', 'checklist'),
  manageCompetitors: article('manage-competitors', 'How to manage your competitors', 'scale'),
  writingInstructions: article('writing-instructions', 'How to set writing instructions', 'document'),
  knowledgeUploads: article('knowledge-base-uploads', 'How to fill your knowledge base', 'folder'),
  knowledgeSitemap: article('knowledge-base-sitemap', 'How to index your site for agents', 'globe'),
  documents: article('manage-documents', 'How documents work in Orchly', 'document'),
  reports: article('create-and-share-reports', 'How to create and share a report', 'chart'),

  integrations: article('integrations-overview', 'What you can connect to Orchly', 'plug'),
  connectGsc: article('connect-google-search-console', 'How to connect Search Console', 'plug'),
  connectGa: article('connect-google-analytics', 'How to connect Google Analytics 4', 'plug'),
  connectWordpress: article('connect-wordpress', 'How to connect WordPress', 'plug'),
  connectSlack: article('connect-slack', 'How to connect Slack', 'chat'),

  workspaceSettings: article('workspace-settings', 'What workspace settings control', 'checklist'),
  billing: article('billing-and-plans', 'How credits and plans work', 'document'),
  whiteLabel: article('white-label', 'How to white label Orchly', 'image'),
} satisfies Record<string, HelpArticle>

export type HelpArticleKey = keyof typeof HELP_ARTICLES

export const HELP_BASE = 'https://orchly.ai/help'

export function helpUrl(key: HelpArticleKey): string {
  return `${HELP_BASE}/${HELP_ARTICLES[key].slug}/`
}
