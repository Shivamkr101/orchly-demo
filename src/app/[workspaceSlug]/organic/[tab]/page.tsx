'use client'
import { ChartBarIcon, CircleStackIcon, Cog6ToothIcon } from '@heroicons/react/24/solid'

import { usePageLayout } from '@/contexts/LayoutContext'
import { useParams, useRouter } from 'next/navigation'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { OrganicTrafficView } from '@/components/organic/OrganicTrafficView'
import dynamic from 'next/dynamic'
import { useQueryClient } from '@tanstack/react-query'
import { useSampleMode } from '@/lib/edition/sample'
import { DEFAULT_INDEXING_VIEW, gscIndexingQuery, gscIndexingPagesQuery } from '@/components/organic/gsc/indexingQueries'
import { gscSettingsQuery } from '@/components/organic/gsc/useGscData'
import { RouteSkeleton } from '@/components/ui/route-skeleton'

const loadSettings = () => import('@/components/organic/gsc/OrganicSettingsView')
const loadIndexing = () => import('@/components/organic/OrganicIndexingTabs')

// Each sub-tab ships only its own code; Dashboard is the landing tab and stays in the page.
const OrganicSettingsView = dynamic(() => loadSettings().then((m) => m.OrganicSettingsView), { loading: () => <RouteSkeleton variant="page" /> })
const OrganicIndexingTabs = dynamic(() => loadIndexing().then((m) => m.OrganicIndexingTabs), { loading: () => <RouteSkeleton variant="page" /> })

const SUB_TABS = [
  { key: 'dashboard', label: 'Dashboard', Icon: ChartBarIcon },
  { key: 'indexing', label: 'Indexing', Icon: CircleStackIcon },
  { key: 'settings', label: 'Settings', Icon: Cog6ToothIcon },
] as const

export default function OrganicTabPage() {
  usePageLayout({ activeTab: 'organic-traffic', noTopPadding: true })
  const router = useRouter()
  const slug = useParams().workspaceSlug as string
  const tabParam = useParams().tab as string
  const view = SUB_TABS.some((t) => t.key === tabParam) ? tabParam : 'dashboard'
  const qc = useQueryClient()
  const sampleMode = useSampleMode()

  // Pointing at a sub-tab starts its code and its first reads, so the click lands on data.
  const warm = (key: string) => {
    router.prefetch(`/${slug}/organic/${key}`)
    if (key === 'settings') {
      void loadSettings()
      void qc.prefetchQuery(gscSettingsQuery(slug, sampleMode))
    }
    if (key === 'indexing') {
      void loadIndexing()
      const connected = qc.getQueryData<{ gsc?: boolean }>(['organic-status', slug, sampleMode])?.gsc
      if (!connected) return
      void qc.prefetchQuery(gscIndexingQuery(slug, DEFAULT_INDEXING_VIEW.range, sampleMode))
      void qc.prefetchQuery(gscIndexingPagesQuery(slug, { statusFilter: null, sort: DEFAULT_INDEXING_VIEW.sort, page: 0, pageSize: DEFAULT_INDEXING_VIEW.pageSize, range: DEFAULT_INDEXING_VIEW.range }, sampleMode))
    }
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <Tabs value={view} onValueChange={(key) => router.push(`/${slug}/organic/${key}`)}>
        <TabsList>
          {SUB_TABS.map((t) => (
            <TabsTrigger key={t.key} value={t.key} icon={t.Icon} onMouseEnter={() => warm(t.key)} onFocus={() => warm(t.key)}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="flex-1 overflow-auto">
        {view === 'dashboard' ? <OrganicTrafficView /> : view === 'indexing' ? <OrganicIndexingTabs /> : <OrganicSettingsView />}
      </div>
    </div>
  )
}
