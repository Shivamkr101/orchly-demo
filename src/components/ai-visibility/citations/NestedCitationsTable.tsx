'use client'
import { LinkIcon } from '@heroicons/react/24/outline'

import React, { useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { useDebounce } from 'use-debounce'
import { useQueries, useQueryClient, queryOptions } from '@tanstack/react-query'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { useCitations, usePromptScope, appendPromptScope, CITATIONS_TAB_PAGE_SIZE, type CitationsArgs } from '@/hooks/useAIVisibilityData'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { citationSourceQuery } from './source-queries'
import { CitationUrlsTable, type CitationUrlRow } from './CitationUrlsTable'
import { CitationDomainsTable, type CitationDomainRow, type CitedPage } from './CitationDomainsTable'
import { applyFilters, type ActiveFilter } from '@/components/ui/filter'

// Both drawers carry the markdown renderer; each loads the first time it opens.
const CitationPageDrawer = dynamic(() => import('./CitationPageDrawer').then((m) => m.CitationPageDrawer), { ssr: false })
const CitationSourceDrawer = dynamic(() => import('./CitationSourceDrawer').then((m) => m.CitationSourceDrawer), { ssr: false })

/** The Citations tab payload (see citationsTabQuery): domains with pages, metrics, pagination. */
/** One cited domain of the Citations payload. */
export interface CitedDomain {
  domain: string
  totalCitations?: number
  uniquePages?: number
  usedPercentage?: number
  sourceType?: string | null
  contentType?: string | null
  mentionsBrand?: boolean | null
  isOwnDomain?: boolean
  /** Absent on payloads that predate it; the server then filters competitors. */
  isCompetitorDomain?: boolean
  platformsUsed?: string[]
  platforms?: string[]
  pages?: CitedPage[]
  dailyData?: { date: string; citations: number }[]
}

interface CitationsMetrics {
  totalSources?: number
  sourcesMentioningBrand?: number
  ownerCounts?: { ourBrand: number; competitors: number; others: number }
  contentTypeCounts?: Record<string, number>
  sourceTypeCounts?: Record<string, number>
}

export interface CitationsPayload {
  data: CitedDomain[]
  metrics: CitationsMetrics | null
  pagination: { totalCount?: number; total?: number } | null
}

interface NestedCitationsTableProps {
  /** The tab's one payload, shared with its charts. */
  payload?: CitationsPayload
  loading: boolean
  refreshing?: boolean
  /** The payload's filters, for the rare fallbacks that must ask the server (see below). */
  args: Omit<CitationsArgs, 'sampleMode' | 'scope'>
  selectedTopic: string
  dateRange: { start_date: string; end_date: string }
  selectedModel: string
  primaryBrandDomain?: string
  subTab: 'all-sources' | 'my-pages' | 'all-urls'
  brandFilter?: 'all' | 'own' | 'competitor'
  workspaceId?: string
  /** Rendered at the left of the table's toolbar row. */
  toolbar?: React.ReactNode
  /** Rendered at the right of the toolbar, before the search box and Export. */
  toolbarRight?: React.ReactNode
  /** A second toolbar row under the first, for the filter bar. */
  subToolbar?: React.ReactNode
  /** Row filters from that bar, applied here so search, sort and paging all see the same set. */
  rowFilters?: ActiveFilter[]
  /** Server-streamed CSV of the full list, in place of the table's client-side export. */
  onExport?: () => void
  /** Prompt scope in place of the page's filters (one prompt's drawer passes `prompt_id=`). */
  scope?: string
  /** Toolbar search position and a pinned source column, for a narrow frame such as a drawer. */
  searchAlign?: 'left' | 'right'
  pinFirstColumn?: boolean
}

const includes = (v: unknown, q: string) => typeof v === 'string' && v.toLowerCase().includes(q)

/** A domain's pages, loaded the first time its row opens (cached per domain and filters). */
function domainUrlsQuery(a: {
  domain: string; workspaceId?: string; dateRange: { start_date: string; end_date: string }; topicId: string; platform: string; scope?: string; sampleMode: boolean
}) {
  return queryOptions({
    queryKey: ['citations-domain-urls', a.workspaceId ?? null, a.domain, a.dateRange.start_date, a.dateRange.end_date, a.topicId, a.platform, a.scope || null, a.sampleMode],
    queryFn: async ({ signal }): Promise<CitedPage[]> => {
      if (a.sampleMode) return sample('ai-visibility.domainPages', a.domain, a.platform)
      const params = new URLSearchParams({ domain: a.domain, workspace_id: a.workspaceId || '', ...a.dateRange })
      if (a.topicId && a.topicId !== 'all') params.append('topic_id', a.topicId)
      if (a.platform && a.platform !== 'all') params.append('model', a.platform)
      appendPromptScope(params, a.scope)
      const res = await fetch(`/api/ai-visibility/citations/domain-urls?${params}`, { signal })
      if (!res.ok) throw new Error('Failed to load the pages')
      return (await res.json()).pages || []
    },
    staleTime: 10 * 60 * 1000,
  })
}

export function NestedCitationsTable({
  payload,
  loading,
  refreshing,
  args,
  selectedTopic,
  dateRange,
  selectedModel,
  primaryBrandDomain,
  subTab,
  workspaceId: workspaceIdProp,
  brandFilter = 'all',
  toolbar,
  toolbarRight,
  subToolbar,
  rowFilters,
  onExport,
  scope,
  searchAlign,
  pinFirstColumn,
}: NestedCitationsTableProps) {
  const currentId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const workspaceId = workspaceIdProp || currentId
  const sampleMode = useSampleMode()
  const pageScope = usePromptScope(workspaceId)
  const promptScope = scope ?? pageScope
  const qc = useQueryClient()

  const [drawerUrl, setDrawerUrl] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [sourceDrawer, setSourceDrawer] = useState<{ domain: string; url?: string } | null>(null)
  const [sourceEverOpened, setSourceEverOpened] = useState(false)
  const openSource = (s: { domain: string; url?: string }) => { setSourceDrawer(s); setSourceEverOpened(true) }

  /*
   * Search lives here, not in the page. The loaded payload is normally the whole list, so a search
   * narrows it in the browser at once; only a list longer than the payload asks the server.
   */
  const [search, setSearch] = useState('')
  const [debouncedSearch] = useDebounce(search, 300)
  const rows0: CitedDomain[] = payload?.data ?? []
  const total = payload?.pagination?.totalCount ?? payload?.pagination?.total ?? rows0.length
  const loadedAll = total <= rows0.length
  const needServerSearch = !!debouncedSearch.trim() && !loadedAll
  // Own is answered from the payload (isOwnDomain). Competitor needs the tracked competitor domains,
  // which the payload carries only as `isCompetitorDomain`; without it, the server filters as before.
  const competitorKnown = rows0.length === 0 || typeof rows0[0]?.isCompetitorDomain === 'boolean'
  const needServerCompetitor = brandFilter === 'competitor' && !competitorKnown
  const server = useCitations({
    ...args, page: 1, pageSize: CITATIONS_TAB_PAGE_SIZE, includeAllPages: true,
    searchQuery: needServerSearch ? debouncedSearch.trim() : undefined,
    brandFilter: needServerCompetitor ? 'competitor' : undefined,
    scope: promptScope,
  }, needServerSearch || needServerCompetitor)
  const useServer = needServerSearch || needServerCompetitor
  const source: CitedDomain[] = useServer ? server.data?.data ?? [] : rows0

  // Rows narrowed in the browser: ownership, then the search, as the server narrows them.
  const q = search.trim().toLowerCase()
  const domains = useMemo(() => {
    let list = source
    if (brandFilter === 'own') list = list.filter((d) => d.isOwnDomain)
    else if (brandFilter === 'competitor' && !needServerCompetitor) list = list.filter((d) => d.isCompetitorDomain)
    return list
  }, [source, brandFilter, needServerCompetitor])

  /*
   * Domain rows. The domain view shows no pages of its own: a row's pages load from domain-urls when
   * it opens, as they always have (that route ignores the content and source type selects, and has
   * no row cap).
   */
  const enrichedData = useMemo(() => domains.map((d) => ({
    ...d,
    sourceType: d.sourceType || null,
    contentType: d.contentType || null,
    platforms: d.platformsUsed || d.platforms || [],
    pages: subTab === 'all-sources' ? [] : (d.pages || []).map((p) => ({
      ...p,
      citations: p.citations || p.citationCount || 0,
      sourceType: p.sourceType || p.semanticSourceType,
      contentType: p.contentType,
      platformsUsed: p.platformsUsed || p.platforms || [],
      mentionsBrand: p.mentionsBrand,
      usedPercentage: p.usedPercentage || 0,
    })),
  })), [domains, subTab])

  const sortedData = useMemo(() => {
    if (subTab === 'all-sources') {
      const list = q ? enrichedData.filter((d) => includes(d.domain, q)) : enrichedData
      return [...list].sort((a, b) => (b.usedPercentage || 0) - (a.usedPercentage || 0))
    }
    const urls: CitationUrlRow[] = []
    enrichedData.forEach((domain) => {
      if (subTab === 'my-pages' && primaryBrandDomain && domain.domain?.toLowerCase() !== primaryBrandDomain.toLowerCase()) return
      domain.pages?.forEach((page) => {
        if (q && !(includes(page.url, q) || includes(page.title, q) || includes(domain.domain, q))) return
        urls.push({
          url: page.url,
          domain: domain.domain,
          title: page.title,
          citationCount: page.citations || page.citationCount || 0,
          avgPosition: page.avgPosition,
          contentType: page.contentType,
          sourceType: page.sourceType || page.semanticSourceType,
          platforms: page.platformsUsed || page.platforms || [],
          mentionsBrand: page.mentionsBrand,
          usedPercentage: page.usedPercentage || 0,
        })
      })
    })
    return urls.sort((a, b) => b.usedPercentage - a.usedPercentage)
  }, [enrichedData, subTab, primaryBrandDomain, q])

  /*
   * Filters resolve here rather than in the table so the row count, the search and the pagination
   * footer all agree. `mentionsBrand` is mapped to the three words the filter offers, since the
   * underlying value is a boolean-or-null that nobody would think to filter on as "null".
   */
  const filteredRows = useMemo(() => applyFilters<CitationUrlRow | CitedDomain>(sortedData, rowFilters ?? [], (row, field) => {
    const get = (key: string): unknown => Reflect.get(row, key)
    if (field === 'mentionsBrand') {
      const m = get('mentionsBrand')
      return m === true ? 'yes' : m === false ? 'no' : 'unknown'
    }
    if (field === 'title') return `${get('title') || ''} ${get('url') || ''}`
    return get(field)
  }), [sortedData, rowFilters])

  // Domain rows opened so far, each with its pages query.
  const [expanded, setExpanded] = useState<string[]>([])
  const pageArgs = { workspaceId, dateRange, topicId: selectedTopic, platform: selectedModel, scope: promptScope, sampleMode: sampleMode }
  const pageQueries = useQueries({ queries: expanded.map((domain) => domainUrlsQuery({ domain, ...pageArgs })) })
  const pagesByDomain: Record<string, CitedPage[]> = {}
  const loadingDomains = new Set<string>()
  expanded.forEach((d, i) => {
    const pq = pageQueries[i]
    if (pq?.data) pagesByDomain[d] = pq.data
    else if (pq?.isLoading) loadingDomains.add(d)
  })
  const loadDomainPages = (domain: string) => setExpanded((prev) => (prev.includes(domain) ? prev : [...prev, domain]))

  // Resting on a row's source warms its drawer, so the click opens on data.
  const sourceArgs = { workspaceId, topicId: selectedTopic, dateRange, platform: selectedModel, scope: promptScope, sampleMode: sampleMode }
  const warmSource = (s: { domain: string; url?: string }) => {
    void import('./CitationSourceDrawer')
    void qc.prefetchQuery(citationSourceQuery({ ...sourceArgs, domain: s.domain, url: s.url }))
  }

  if (loading && !payload) {
    return (
      <Card>
        <div className="space-y-3 p-card">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      </Card>
    )
  }

  if (rows0.length === 0) {
    return (
      <Card>
        <EmptyState
          variant="section"
          icon={LinkIcon}
          title="No citations yet"
          className="h-100"
        />
      </Card>
    )
  }

  const tableRefreshing = refreshing || (useServer && server.isFetching)

  const drawers = (
    <>
      {drawerUrl && (
        <CitationPageDrawer
          url={drawerUrl}
          workspaceId={workspaceId}
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
        />
      )}
      {sourceEverOpened && (
        <CitationSourceDrawer
          domain={sourceDrawer?.domain || null}
          url={sourceDrawer?.url}
          workspaceId={workspaceId}
          topicId={selectedTopic}
          dateRange={dateRange}
          platform={selectedModel}
          scope={promptScope}
          open={!!sourceDrawer}
          onOpenChange={(o) => { if (!o) setSourceDrawer(null) }}
        />
      )}
    </>
  )

  if (subTab !== 'all-sources') {
    return (
      <div className="space-y-4 pb-12">
        <CitationUrlsTable
          rows={filteredRows as CitationUrlRow[]}
          loading={loading}
          refreshing={tableRefreshing}
          primaryBrandDomain={primaryBrandDomain}
          toolbar={toolbar}
          toolbarRight={toolbarRight}
          subToolbar={subToolbar}
          onSearchChange={setSearch}
          onExport={onExport}
          onOpenSource={(r) => openSource({ domain: r.domain || r.url, url: r.url })}
          onSourceIntent={(r) => warmSource({ domain: r.domain || r.url, url: r.url })}
          onViewContent={(url) => { setDrawerUrl(url); setDrawerOpen(true) }}
          searchAlign={searchAlign}
          pinFirstColumn={pinFirstColumn}
        />
        {drawers}
      </div>
    )
  }

  return (
    <div className="space-y-4 pb-12">
      <CitationDomainsTable
        rows={filteredRows as CitationDomainRow[]}
        loading={loading}
        refreshing={tableRefreshing}
        primaryBrandDomain={primaryBrandDomain}
        toolbar={toolbar}
        toolbarRight={toolbarRight}
        subToolbar={subToolbar}
        onSearchChange={setSearch}
        onExport={onExport}
        pagesByDomain={pagesByDomain}
        loadingDomains={loadingDomains}
        onExpandDomain={loadDomainPages}
        onOpenSource={openSource}
        onSourceIntent={warmSource}
        searchAlign={searchAlign}
        pinFirstColumn={pinFirstColumn}
      />
      {drawers}
    </div>
  )
}
