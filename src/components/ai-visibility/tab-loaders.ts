/**
 * Each AI Visibility tab's code chunk, shared by the section (next/dynamic) and the header (hover
 * warm-up), so pointing at a tab starts the same download its click will use.
 */
export const TAB_LOADERS = {
  prompts: () => import('./tabs/PromptsTab'),
  citations: () => import('./tabs/SourcesTab'),
  competitors: () => import('./tabs/ComparisonTab'),
  perception: () => import('./perception/PerceptionTab'),
  'query-fanouts': () => import('./tabs/QueryFanoutsTab'),
  settings: () => import('./tabs/SettingsTab'),
} as const

/** The tab in an AI Visibility path (`/<slug>/ai-visibility/<tab>`), or null on the section root. */
export function tabFromPath(pathname: string | null | undefined): string | null {
  const m = (pathname || '').match(/\/ai-visibility\/([^/?#]+)/)
  return m ? decodeURIComponent(m[1]) : null
}

/**
 * Moves to another AI Visibility tab without a navigation: the section layout reads the tab from the
 * path, so pushing the URL is enough and nothing above the tab body remounts.
 */
export function goToTab(workspaceSlug: string, tab: string, search = '') {
  window.history.pushState(null, '', `/${workspaceSlug}/ai-visibility/${tab}${search ? `?${search}` : ''}`)
}
