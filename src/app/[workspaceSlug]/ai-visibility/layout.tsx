import type { ReactNode } from 'react'
import { AIVisibilitySection } from '@/components/ai-visibility/AIVisibilitySection'

/*
 * The AI Visibility section lives here, not in the tab pages: the header, the filters and the shared
 * reads stay mounted while the tab changes, and the header switches tabs with history.pushState, so
 * a tab switch is a client-side swap of the tab body with no server round trip. The pages below are
 * empty; they exist so every /ai-visibility/<tab> URL resolves on a direct load.
 */
export default function AIVisibilityLayout({ children }: { children: ReactNode }) {
  return <AIVisibilitySection>{children}</AIVisibilitySection>
}
