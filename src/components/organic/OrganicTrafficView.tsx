'use client'
import { ExclamationTriangleIcon } from '@heroicons/react/24/solid'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { hashKey, useQuery, useQueryClient } from '@tanstack/react-query'
import { PageBody } from '@/components/ui/page'
import { Skeleton } from '@/components/ui/skeleton'
import { useParams } from 'next/navigation'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { GscFilterBar } from './gsc/GscFilterBar'
import { GscDimensionTable } from './gsc/GscDimensionTable'
import { DEFAULT_FILTERS, useOrganicStatus } from './gsc/useGscData'
import type { SourceSync } from './gsc/useGscData'
import { OrganicMetricsChart } from './report/OrganicMetricsChart'
import { organicOverviewQuery, overviewSeededKeys } from './report/useOrganicData'
import type { OrganicFilters } from './report/useOrganicData'
import { OverviewGate } from './shared/queries'
import { reportViewTiming } from '@/lib/perf/view-timing'
import { useSampleMode } from '@/lib/edition/sample'
import type { Platform } from './report/metrics'
import { EmptyState, type HelpArticleKey } from '@/components/ui/empty-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { OverviewCards, type CardKey, type PickDim } from './overview/OverviewCards'
import { DataTableFrameContext } from '@/components/ui/data-table'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'

/* What a card's expand button opens in the drawer: a dimension's full table, or a grouped one. */
type DrawerKey = CardKey | 'cluster' | 'group'
const DRAWER_TABLE_FRAME = { stickyHeader: true, stickyHeaderOffset: 250 }
const DRAWER_TITLE: Record<DrawerKey, string> = {
  query: 'Keywords', page: 'Pages', source: 'Sources', channel: 'Channels', country: 'Countries', device: 'Devices', events: 'Events',
  cluster: 'Topic clusters', group: 'Content groups',
}
// Search Console is the default view and ships with the page; the other platforms' tables load
// when someone picks that platform.
const BingDimensionTable = dynamic(() => import('./bing/BingDimensionTable').then((m) => m.BingDimensionTable))
const GscGroupTable = dynamic(() => import('./gsc/GscGroupTable').then((m) => m.GscGroupTable))
const GaDimensionTable = dynamic(() => import('./report/GaDimensionTable').then((m) => m.GaDimensionTable))
const GaEventsTable = dynamic(() => import('./report/GaEventsTable').then((m) => m.GaEventsTable))
const CombinedDimensionTable = dynamic(() => import('./report/CombinedDimensionTable').then((m) => m.CombinedDimensionTable))
const GaGroupTable = dynamic(() => import('./report/GaGroupTable').then((m) => m.GaGroupTable))
const CombinedGroupTable = dynamic(() => import('./report/CombinedGroupTable').then((m) => m.CombinedGroupTable))


const GSC_LOGO = '/provider-logos/google-search-console-icon.webp'
const GA_LOGO = '/provider-logos/google-analytics.webp'
const BING_LOGO = '/provider-logos/Bing.svg'
/* The platform tabs. Labels stay short so the row reads as tabs rather than a sentence; the
   logos carry the brand, and `title` spells out the combined view on hover. */
const platformIcon = (logos: string[]) => {
  const Icon = () => (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      {logos.map((src) => <img key={src} src={src} alt="" className="size-4 rounded-sm object-contain" />)}
    </span>
  )
  return Icon
}
const PLATFORMS: { value: Platform; label: string; title: string; Icon: React.ComponentType }[] = [
  { value: 'gsc', label: 'Search Console', title: 'Google Search Console', Icon: platformIcon([GSC_LOGO]) },
  { value: 'ga4', label: 'Analytics', title: 'Google Analytics (GA4)', Icon: platformIcon([GA_LOGO]) },
  { value: 'both', label: 'Combined', title: 'Search Console + Analytics', Icon: platformIcon([GSC_LOGO, GA_LOGO]) },
  { value: 'bing', label: 'Bing', title: 'Bing Webmaster Tools', Icon: platformIcon([BING_LOGO]) },
]

// Shown when the platform's source is not connected.
const CONNECT_COPY: Record<Platform, { title: string; body: string; logos: string[]; docs: HelpArticleKey[] }> = {
  gsc: { title: 'Connect Google Search Console', body: 'See your organic clicks, impressions, keywords, and pages once Search Console is connected.', logos: [GSC_LOGO], docs: ['connectGsc', 'organic'] },
  ga4: { title: 'Connect Google Analytics', body: 'See your traffic, sources, channels, and conversions once GA4 is connected.', logos: [GA_LOGO], docs: ['connectGa', 'organic'] },
  bing: { title: 'Connect Bing Webmaster Tools', body: 'See your Bing clicks, impressions, keywords, and pages, and reach Copilot and ChatGPT Search, once Bing is connected.', logos: [BING_LOGO], docs: ['integrations', 'organic'] },
  both: { title: 'Connect Search Console & Analytics', body: 'Connect at least one source to see your organic performance here.', logos: [GSC_LOGO, GA_LOGO], docs: ['connectGsc', 'connectGa'] },
}

const ConnectState: React.FC<{ platform: Platform; slug: string }> = ({ platform, slug }) => {
  const c = CONNECT_COPY[platform]
  return (
    <EmptyState
      variant="blocked"
      logos={c.logos}
      title={c.title}
      description={c.body}
      docs={c.docs}
      action={
        <Button asChild>
          <a href={`/${slug}/settings/integrations`}>Connect</a>
        </Button>
      }
    />
  )
}

const SYNC_COPY: Record<Platform, { title: string; body: string; logos: string[]; docs: HelpArticleKey[] }> = {
  gsc: { title: 'Pulling your Search Console data', body: 'We are fetching up to 16 months of clicks, impressions and keywords. Large sites can take a little longer.', logos: [GSC_LOGO], docs: ['organic', 'topicClusters'] },
  ga4: { title: 'Pulling your Analytics data', body: 'We are fetching your traffic, sources and conversions from GA4.', logos: [GA_LOGO], docs: ['connectGa', 'organic'] },
  bing: { title: 'Pulling your Bing data', body: 'We are fetching your Bing clicks, impressions, keywords and pages.', logos: [BING_LOGO], docs: ['integrations', 'organic'] },
  both: { title: 'Pulling your organic data', body: 'We are fetching your traffic from the sources you connected.', logos: [GSC_LOGO, GA_LOGO], docs: ['organic', 'contentGroups'] },
}

/**
 * Connected, but the first pull has not finished. Distinct from the Connect state and from a
 * zeroed dashboard: charts full of noughts read as "you have no traffic" rather than "we have not
 * fetched it yet".
 */
const SyncingState: React.FC<{ platform: Platform }> = ({ platform }) => {
  const c = SYNC_COPY[platform]
  return <EmptyState variant="waiting" logos={c.logos} docs={c.docs} title={c.title} description={c.body} />
}

type SourceKey = 'gsc' | 'ga4' | 'bing'
const SOURCE_LOGOS: Record<SourceKey, string> = { gsc: GSC_LOGO, ga4: GA_LOGO, bing: BING_LOGO }

/**
 * We cannot read this source and only the customer can fix it. Distinct from SyncingState: `syncing`
 * means "has never synced successfully", which a permanently broken source also is, so without this
 * a dead connection would show the pulling animation forever.
 */
const BrokenState: React.FC<{ sync: SourceSync; source: SourceKey; slug: string }> = ({ sync, source, slug }) => (
  <EmptyState
    variant="blocked"
    logos={[SOURCE_LOGOS[source]]}
    docs={['integrations']}
    title="We lost access to this account"
    description={sync.message ?? 'Reconnect the account to start pulling data again.'}
    action={
      <Button asChild>
        <a href={`/${slug}/settings/integrations`}>Reconnect</a>
      </Button>
    }
  />
)

/**
 * Non-blocking: the dashboard below is real, it is just not current. Says how old the numbers are
 * rather than letting a stale figure pass as today's.
 */
const SyncNotice: React.FC<{ notices: { source: SourceKey; sync: SourceSync }[]; slug: string }> = ({ notices, slug }) => (
  <div className="flex flex-col gap-2">
    {notices.map(({ source, sync }) => (
      <Alert key={source} tone={sync.needsReconnect ? 'warning' : 'neutral'}>
        <ExclamationTriangleIcon />
        <AlertDescription className="flex items-center gap-3">
          <Badge tone={sync.needsReconnect ? 'amber' : 'gray'}>
            {sync.needsReconnect ? 'Reconnect needed' : 'Not current'}
          </Badge>
          <span className="min-w-0 flex-1">{sync.message}</span>
          {sync.needsReconnect && (
            <Button asChild variant="secondary" size="sm">
              <a href={`/${slug}/settings/integrations`}>Reconnect</a>
            </Button>
          )}
        </AlertDescription>
      </Alert>
    ))}
  </div>
)

export function OrganicTrafficView() {
  const workspaceSlug = useParams().workspaceSlug as string
  const [platform, setPlatform] = useState<Platform>('gsc')
  const [filters, setFilters] = useState<OrganicFilters>(DEFAULT_FILTERS)
  /** The full table open in the drawer, if any. */
  const [drawer, setDrawer] = useState<DrawerKey | null>(null)

  const qc = useQueryClient()
  const sampleMode = useSampleMode()

  /*
   * The first screen in ONE request: connection status, KPI cards, the daily chart and the first
   * table (/api/organic/overview). It fills the widgets' own caches and the status cache, and it does
   * not wait for a separate status check. Each filter change is again one request for all three.
   */
  const overview = useQuery({
    ...organicOverviewQuery(qc, platform, workspaceSlug, filters, sampleMode),
    enabled: !!workspaceSlug,
    staleTime: 60_000,
  })
  // While it is in flight, the widgets whose answers it carries wait for it instead of asking too.
  const gateKeys = overview.isFetching ? overviewSeededKeys(platform, workspaceSlug, filters, sampleMode).map(hashKey).join('|') : ''
  const gate = useMemo(() => new Set(gateKeys ? gateKeys.split('|') : []), [gateKeys])

  // The status the overview wrote (or a copy restored from the last visit). Fetched on its own only
  // if the overview failed.
  const statusQuery = useOrganicStatus(workspaceSlug, overview.isError)
  const status = overview.data?.status ?? statusQuery.data
  const statusLoading = !status && !(overview.isError && statusQuery.isError)

  const connected = platform === 'both' ? !!(status?.gsc || status?.ga4) : platform === 'ga4' ? !!status?.ga4 : platform === 'bing' ? !!status?.bing : !!status?.gsc
  /* Connected but nothing landed yet. 'both' waits only while EVERY connected source is still
     pulling; once one has data there is a real dashboard to show. */
  const syncing = platform === 'both'
    ? !!((status?.gsc ? status?.syncing?.gsc : true) && (status?.ga4 ? status?.syncing?.ga4 : true))
    : !!status?.syncing?.[platform]

  /*
   * Per-source state, for the sources this platform actually shows. These two derivations split off
   * the zeros that are not "no traffic". `state` is absent on an older cached status response, so
   * everything here falls back to plain rendering without it.
   */
  const activeSources: { source: SourceKey; sync: SourceSync }[] = (platform === 'both' ? (['gsc', 'ga4'] as SourceKey[]) : [platform as SourceKey])
    .filter((src) => !!status?.[src])
    .map((src) => ({ source: src, sync: status?.state?.[src] }))
    .filter((x): x is { source: SourceKey; sync: SourceSync } => !!x.sync)

  // Block only when there is nothing left to show. With one source of two broken, the other still
  // has a real dashboard, so that case degrades to a notice above the numbers.
  const blockedBy = activeSources.length > 0 && activeSources.every((x) => x.sync.state === 'broken') ? activeSources[0] : null
  const notices = blockedBy ? [] : activeSources.filter((x) => !!x.sync.message)


  /** Pointing at a platform starts its first screen: one overview request. */
  const prefetchPlatform = (p: Platform) => {
    if (!workspaceSlug || p === platform) return
    void qc.prefetchQuery({ ...organicOverviewQuery(qc, p, workspaceSlug, filters, sampleMode), staleTime: 60_000 })
  }


  // Click-to-numbers for the dashboard, once per page load: restored from the last visit, already in
  // memory from earlier in this session, or waited on.
  const mountedAt = useRef({ at: typeof performance !== 'undefined' ? performance.now() : 0, had: overview.data ? overview.dataUpdatedAt : null as number | null })
  useEffect(() => {
    if (!overview.data) return
    const had = mountedAt.current.had
    const pageLoadedAt = typeof performance !== 'undefined' ? performance.timeOrigin : 0
    reportViewTiming({
      view: 'organic-dashboard',
      source: had == null ? 'network' : had < pageLoadedAt ? 'persisted' : 'memory',
      ms: performance.now() - mountedAt.current.at,
    })
  }, [overview.data])

  const onPickValue = (dim: PickDim, value: string) => {
    if (dim === 'branded') { setFilters((f) => ({ ...f, brandedMode: value as OrganicFilters['brandedMode'] })); return }
    if (dim === 'source') setFilters((f) => ({ ...f, sourceContains: value }))
    else if (dim === 'channel') setFilters((f) => ({ ...f, channel: (f.channel ?? []).includes(value) ? f.channel : [...(f.channel ?? []), value] }))
    else if (dim === 'query' || dim === 'page') setFilters((f) => ({ ...f, text: [...f.text.filter((t) => !(t.field === dim && t.op === 'eq')), { field: dim, op: 'eq', value }] }))
    else if (dim === 'country') setFilters((f) => ({ ...f, country: f.country.includes(value) ? f.country : [...f.country, value] }))
    else setFilters((f) => ({ ...f, device: f.device.includes(value) ? f.device : [...f.device, value] }))
  }


  const renderTable = (key: DrawerKey) => {
    if (key === 'cluster') return <GscGroupTable workspaceSlug={workspaceSlug} filters={filters} by="cluster" />
    if (key === 'group') {
      if (platform === 'ga4') return <GaGroupTable workspaceSlug={workspaceSlug} filters={filters} />
      if (platform === 'both') return <CombinedGroupTable workspaceSlug={workspaceSlug} filters={filters} />
      return <GscGroupTable workspaceSlug={workspaceSlug} filters={filters} by="group" />
    }
    if (platform === 'bing') return <BingDimensionTable workspaceSlug={workspaceSlug} filters={filters} dim={key as 'query' | 'page'} onPickValue={onPickValue} />
    if (platform === 'gsc') return <GscDimensionTable workspaceSlug={workspaceSlug} filters={filters} dimension={key as 'query' | 'page' | 'country' | 'device'} onPickValue={onPickValue} />
    if (key === 'events') return <GaEventsTable workspaceSlug={workspaceSlug} filters={filters} />
    if (platform === 'ga4') return <GaDimensionTable workspaceSlug={workspaceSlug} filters={filters} dimension={key as 'page' | 'source' | 'channel' | 'country' | 'device'} />
    // both
    if (key === 'page' || key === 'country' || key === 'device') return <CombinedDimensionTable workspaceSlug={workspaceSlug} filters={filters} dimension={key} />
    if (key === 'query') return <GscDimensionTable workspaceSlug={workspaceSlug} filters={filters} dimension="query" onPickValue={onPickValue} />
    return <GaDimensionTable workspaceSlug={workspaceSlug} filters={filters} dimension={key as 'source' | 'channel'} />
  }

  const toolbar = (
        <div className="flex items-center gap-3 flex-wrap">
          <Tabs value={platform} onValueChange={(v) => setPlatform(v as Platform)}>
            <TabsList variant="secondary">
              {PLATFORMS.map((p) => (
                <TabsTrigger key={p.value} value={p.value} icon={p.Icon} title={p.title} onMouseEnter={() => prefetchPlatform(p.value)} onFocus={() => prefetchPlatform(p.value)}>
                  {p.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="flex-1 min-w-0">{connected && <GscFilterBar platform={platform} filters={filters} onChange={setFilters} />}</div>
        </div>
  )

  /* The platform picker and filters sit close above what they filter; the table below is its own
     section. */
  return (
    <PageBody>
        {statusLoading ? (
          <div className="flex flex-col gap-4">{toolbar}<Skeleton className="h-96 w-full rounded-xl" /></div>
        ) : !connected ? (
          <div className="flex flex-col gap-4">{toolbar}<ConnectState platform={platform} slug={workspaceSlug} /></div>
        ) : blockedBy ? (
          <div className="flex flex-col gap-4">{toolbar}<BrokenState sync={blockedBy.sync} source={blockedBy.source} slug={workspaceSlug} /></div>
        ) : syncing ? (
          <div className="flex flex-col gap-4">{toolbar}<SyncingState platform={platform} /></div>
        ) : (
          <OverviewGate.Provider value={gate}>
            <div className="flex flex-col gap-4">
              {toolbar}
              {notices.length > 0 && <SyncNotice notices={notices} slug={workspaceSlug} />}
              {platform === 'bing' && filters.text.length > 0 && (
                <p className="text-xs text-muted-foreground">Filters narrow the Bing tables. Bing reports its totals unfiltered.</p>
              )}
              <OrganicMetricsChart platform={platform} workspaceSlug={workspaceSlug} filters={filters} />
            </div>

            {/* Every dimension at once as cards; a card's expand button opens its full table in the drawer. */}
            <OverviewCards
              platform={platform}
              sources={{ gsc: !!status?.gsc, ga4: !!status?.ga4 }}
              workspaceSlug={workspaceSlug}
              filters={filters}
              onPick={onPickValue}
              onExpand={(card, grouped) => setDrawer(grouped ? (card === 'query' ? 'cluster' : 'group') : card)}
            />
            <Sheet open={!!drawer} onOpenChange={(o) => { if (!o) setDrawer(null) }}>
              {/* No autofocus: opening the drawer to read a table should not put the cursor in its search box. */}
              <SheetContent size="2xl" onOpenAutoFocus={(e) => e.preventDefault()}>
                <SheetHeader>
                  <SheetTitle className="flex items-center gap-2 font-normal">
                    {drawer && DRAWER_TITLE[drawer]}
                    <span className="inline-flex items-center gap-0.5">{PLATFORMS.find((x) => x.value === platform)?.Icon && React.createElement(PLATFORMS.find((x) => x.value === platform)!.Icon)}</span>
                  </SheetTitle>
                  <SheetDescription>Clicking a row filters the dashboard; the filters above apply here too.</SheetDescription>
                </SheetHeader>
                {/* The table scrolls inside itself, under a header that stays put, with the pager below it.
                    The offset is the drawer's own chrome: its insets, padding, title and the table toolbar. */}
                <SheetBody>
                  <DataTableFrameContext.Provider value={DRAWER_TABLE_FRAME}>{drawer && renderTable(drawer)}</DataTableFrameContext.Provider>
                </SheetBody>
              </SheetContent>
            </Sheet>
          </OverviewGate.Provider>
        )}
    </PageBody>
  )
}
