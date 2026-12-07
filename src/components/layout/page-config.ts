import { createRegistry } from '@/lib/edition/registry'

type Crumb = string | { label: string; href: string }

export interface PageConfig {
  title: string
  /** One sentence about the page. The Ask AI panel hands it to the agent as context. */
  description?: string
  /** Parent segments may link (workspace-relative href); the last segment is the current page. */
  breadcrumb?: Crumb[]
}

/** A section with tabs in its URL: /section/<tab>. */
export function tabbed(
  path: string,
  base: string,
  section: string,
  labels: Record<string, string>,
  fallback: string,
  description: string,
): PageConfig {
  const seg = path.split(`${base}/`)[1]?.split('/')[0] || fallback
  const leaf = labels[seg] ?? labels[fallback]
  return { title: leaf, description, breadcrumb: [{ label: section, href: `${base}/${fallback}` }, leaf] }
}

/** Titles for pages added by a paid feature, registered from ee/client.ts. Null when the path is not theirs. */
export type PageConfigResolver = (path: string, leaf?: string) => PageConfig | null

export const pageConfigResolvers = createRegistry<PageConfigResolver>()

function communityPageConfig(path: string): PageConfig | null {
  if (path === '/' || path === '/dashboard') return { title: 'Home', description: 'Welcome to your workspace overview' }
  if (path.startsWith('/brand')) return { title: 'Brand Brain', description: 'What your agents know about your business' }
  if (path.startsWith('/settings')) return { title: 'Settings', description: 'Configure your workspace' }
  if (path.startsWith('/reporting')) return { title: 'Reports', description: 'Performance reports across your channels' }
  if (path.startsWith('/page-360')) return { title: 'Page 360', description: 'Search, traffic and AI answers for every page' }
  if (path.startsWith('/organic')) {
    return tabbed(path, '/organic', 'Organic Traffic', { dashboard: 'Dashboard', indexing: 'Indexing', settings: 'Settings' }, 'dashboard', 'Track your organic search performance')
  }
  if (path.startsWith('/shopping')) {
    return tabbed(path, '/shopping', 'Shopping', { brands: 'Brands', merchants: 'Merchants', products: 'Products', prompts: 'Prompts' }, 'brands', 'Track how your products appear in AI shopping results')
  }
  if (path.startsWith('/ai-visibility')) {
    return tabbed(
      path,
      '/ai-visibility',
      'AI Visibility',
      {
        overview: 'Overview',
        prompts: 'Prompts',
        citations: 'Citations',
        competitors: 'Competitors',
        perception: 'Perception',
        'query-fanouts': 'Query Fanouts',
        settings: 'Settings',
      },
      'overview',
      'Monitor your brand visibility in AI search results',
    )
  }
  if (path.startsWith('/ai-traffic')) {
    return tabbed(path, '/ai-traffic', 'AI Traffic', { analytics: 'Analytics', 'audit-logs': 'Traffic log', settings: 'Settings' }, 'analytics', 'Track AI bot activity on your website')
  }
  return null
}

/**
 * Title and breadcrumb for a workspace path. Also used by the assistant panel, which names the page
 * to the agent with the same words the breadcrumb uses.
 */
export function getPageConfig(pathname: string, leaf?: string): PageConfig {
  const path = pathname.replace(/^\/[^/]+/, '') || '/'
  const community = communityPageConfig(path)
  if (community) return community
  for (const resolve of pageConfigResolvers.list()) {
    const config = resolve(path, leaf)
    if (config) return config
  }
  return { title: 'Page' }
}
