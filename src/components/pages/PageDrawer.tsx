'use client'

/**
 * One page, everything Orchly knows about it (Search Console, GA4, AI search, content), from one
 * request (/api/pages/page). Opened from the Pages table and from any feature that lists pages, so a
 * page reads the same wherever someone starts. Paid features add tabs, badges and sections through
 * the slots in drawer/slots.ts.
 */
import * as React from 'react'
import { useParams } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { ArrowTopRightOnSquareIcon, ChartBarIcon, DocumentTextIcon, KeyIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { Grain } from '@/components/ui/charts/format'
import { Skeleton } from '@/components/ui/skeleton'
import type { PageDetail } from '@/lib/pages/detail'
import { useSampleMode } from '@/lib/edition/sample'
import { pageDetailQuery, pageSeriesQuery } from './queries'
import { dateLabel } from './drawer/format'
import { pageDrawerBadgesSlot, pageDrawerTabs, type PageDrawerTab, type PageDrawerView } from './drawer/slots'
import { OverviewTab } from './drawer/OverviewTab'
import { SearchTab } from './drawer/SearchTab'
import { AiTab } from './drawer/AiTab'
import { ContentTab } from './drawer/ContentTab'

const GRAIN_API: Record<Grain, 'day' | 'week' | 'month'> = { daily: 'day', weekly: 'week', monthly: 'month' }

type TabHead = Pick<PageDrawerTab, 'id' | 'label' | 'icon' | 'order' | 'views' | 'count'>

/** Page 360's own tabs; their content needs more than a registered tab gets (the chart's grain). */
const CORE_TABS: TabHead[] = [
  { id: 'overview', label: 'Overview', icon: ChartBarIcon, order: 10, views: ['full'] },
  { id: 'search', label: 'Keywords', icon: KeyIcon, order: 20, views: ['full'], count: (d) => d.queriesTotal },
  { id: 'ai', label: 'AI search', icon: SparklesIcon, order: 30, views: ['full'], count: (d) => d.citations.length },
  { id: 'content', label: 'Content', icon: DocumentTextIcon, order: 50, views: ['full', 'audit'] },
]

function tabsFor(view: PageDrawerView): TabHead[] {
  return [...CORE_TABS, ...pageDrawerTabs.list()].filter((t) => t.views.includes(view)).sort((a, b) => a.order - b.order)
}

/**
 * One page, in one of two views. Page 360 shows everything (`full`); a feature about the page itself
 * (Site Health) shows only the tabs it registers for `audit`, with the page's text.
 */
export function PageDrawer({ path, open, onOpenChange, periodQuery, view = 'full', detail }: {
  path: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The table's date range, as `range=30d` or `date_from=…&date_to=…`. */
  periodQuery: string
  view?: PageDrawerView
  /** The page's payload when the caller already has it, in place of fetching /api/pages/page. */
  detail?: PageDetail | null
}) {
  const tabs = tabsFor(view)
  const initialTab = tabs[0]?.id ?? 'content'
  const slug = useParams().workspaceSlug as string
  const [tab, setTab] = React.useState<string>(initialTab)
  const [grain, setGrain] = React.useState<Grain>('daily')
  React.useEffect(() => { if (open) setTab(initialTab) }, [open, path, initialTab])
  const sampleMode = useSampleMode()

  const supplied = detail !== undefined
  const pagePath = path ?? '/'
  /*
   * The payload carries the daily chart; another grain is its own small read, so a grain switch never
   * refetches the whole page. The previous page's numbers are never shown under a new page's title:
   * placeholder data is kept only for the same path (a period change).
   */
  const fetched = useQuery({
    ...pageDetailQuery(slug, pagePath, periodQuery, sampleMode),
    enabled: open && !!path && !supplied,
    placeholderData: (prev: PageDetail | undefined, prevQuery?: { queryKey: readonly unknown[] }) => (prevQuery?.queryKey[2] === pagePath ? prev : undefined),
  })
  const apiGrain = GRAIN_API[grain]
  const seriesQ = useQuery({
    ...pageSeriesQuery(slug, pagePath, periodQuery, apiGrain === 'day' ? 'week' : apiGrain, sampleMode),
    enabled: open && !!path && !supplied && apiGrain !== 'day',
    placeholderData: (prev: PageDetail['series'] | undefined, prevQuery?: { queryKey: readonly unknown[] }) => (prevQuery?.queryKey[2] === pagePath ? prev : undefined),
  })
  const base = supplied ? detail ?? undefined : fetched.data
  // The chart at the chosen grain: the payload's own daily series, or the separately read one.
  const data = base && apiGrain !== 'day' && !supplied ? { ...base, series: seriesQ.data ?? base.series } : base
  const chartRefreshing = !supplied && apiGrain !== 'day' && (seriesQ.isPlaceholderData || (!seriesQ.data && seriesQ.isFetching))
  const isLoading = supplied ? false : fetched.isPending && !fetched.data
  const error = supplied ? null : fetched.error
  const added = pageDrawerTabs.list().find((t) => t.id === tab)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="2xl">
        <SheetHeader>
          <SheetTitle className="flex min-w-0 items-center gap-2">
            <span className="truncate">{path}</span>
            {data?.url && (
              <a href={data.url} target="_blank" rel="noreferrer" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label="Open the page">
                <ArrowTopRightOnSquareIcon className="size-4" />
              </a>
            )}
          </SheetTitle>
          <SheetDescription asChild>
            <div className="flex flex-wrap items-center gap-2">
              {data && <pageDrawerBadgesSlot.Render data={data} slug={slug} />}
              {view === 'full' && data?.period && (
                <span className="text-foreground-secondary">
                  {dateLabel(data.period.date_from)} – {dateLabel(data.period.date_to)} vs previous period
                </span>
              )}
            </div>
          </SheetDescription>
          <Tabs value={tab} onValueChange={setTab} className="mt-3">
            <TabsList variant="secondary">
              {tabs.map((t) => (
                <TabsTrigger key={t.id} value={t.id} icon={t.icon} count={data ? t.count?.(data) : undefined}>{t.label}</TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </SheetHeader>
        <SheetBody className="flex flex-col gap-6">
          {error ? (
            <p className="tone-red text-sm text-tone-fg">{(error as Error).message}</p>
          ) : isLoading || !data ? (
            <div className="flex flex-col gap-4"><Skeleton className="h-28 w-full" /><Skeleton className="h-72 w-full" /></div>
          ) : added ? (
            <added.Content data={data} slug={slug} />
          ) : tab === 'overview' ? (
            <OverviewTab data={data} slug={slug} grain={grain} onGrain={setGrain} refreshing={chartRefreshing} />
          ) : tab === 'search' ? (
            <SearchTab data={data} />
          ) : tab === 'ai' ? (
            <AiTab data={data} />
          ) : (
            <ContentTab data={data} slug={slug} />
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
