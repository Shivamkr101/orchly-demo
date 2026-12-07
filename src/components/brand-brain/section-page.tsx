'use client'

/** One Brand Brain section, from the shell's shared data (shell.tsx). */
import { EmptyState } from '@/components/ui/empty-state'
import { useBrainPage } from './shell'
import { OverviewView } from './overview'
import { VisualView } from './visual'
import { CompetitorsView } from './competitors'
import { PersonalView, SectionView, StrategyView, VoiceView } from './sections'
import { FilesView, WebsiteView } from './knowledge'

export function BrandBrainSection({ section }: { section: string }) {
  const page = useBrainPage()
  /*
   * The shell only renders a section once the brain has loaded, so this is the belt-and-braces
   * case: say the section has nothing to show rather than leaving the pane blank.
   */
  if (!page) {
    return (
      <EmptyState
        variant="section"
        title="Nothing to show yet"
      />
    )
  }
  const { workspaceId, data, api, go } = page
  switch (section) {
    case 'company':
    case 'products':
    case 'audience':
      return <SectionView key={section} section={section} data={data} api={api} />
    case 'competitors': return <CompetitorsView workspaceId={workspaceId} />
    case 'strategy': return <StrategyView data={data} api={api} />
    case 'voice': return <VoiceView data={data} api={api} />
    case 'visual': return <VisualView data={data} api={api} workspaceId={workspaceId} />
    case 'files': return <FilesView data={data} api={api} />
    case 'website': return <WebsiteView workspaceId={workspaceId} data={data} />
    case 'personal': return <PersonalView data={data} api={api} />
    default: return <OverviewView data={data} api={api} go={go} />
  }
}
