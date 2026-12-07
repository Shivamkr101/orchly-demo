'use client'
import React, { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CitationsSmallCharts } from '../citations/CitationsSmallCharts'
import { NestedCitationsTable } from '../citations/NestedCitationsTable'
import { CitationsChartWithDomains } from '../citations/CitationsChartWithDomains'
import { MissingMentionsTable } from '../citations/MissingMentionsTable'
import { citationsTabQuery, usePromptScope, appendPromptScope, windowFor } from '@/hooks/useAIVisibilityData'
import { useSampleMode } from '@/lib/edition/sample'
import { useViewTiming } from '../use-view-timing'
import { useBrandFilter, BrandPickerConnected } from '../BrandFilterContext'
import { TopicMultiSelect, PlatformMultiSelect, TagMultiSelect, BrandingMultiSelect, IntentMultiSelect } from '../AIVisibilityFilters'
import { addDays, format } from 'date-fns'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PageBody } from '@/components/ui/page'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { DateRange } from 'react-day-picker'
import { ConditionChips, ConditionFilter, type ActiveFilter, type FilterField } from '@/components/ui/filter'
import { SegmentedControl } from '@/components/ui/segmented'
import { Refreshing } from '../refreshing'
import type { SectionTopic } from '../section-topic'

interface SourcesTabProps {
  selectedTopic: string | null
  selectedDateRange: string
  customDateRange?: DateRange
  selectedPlatform: string
  currentTopic?: SectionTopic | null
  workspaceId?: string
  topics: SectionTopic[]
  setSelectedTopic: (topic: string) => void
  handleDateRangeChange: (value: string, customRange?: DateRange) => void
  setSelectedPlatform: (platform: string) => void
  /** The own brand's domain when no single topic is selected. */
  primaryBrandDomain?: string
}

/** A flat daily series for a domain that came without one (sample answers): its total spread evenly. */
function evenSeries(total: number, range: { start_date: string; end_date: string }) {
  const start = new Date(range.start_date)
  const dayCount = Math.ceil((new Date(range.end_date).getTime() - start.getTime()) / 86_400_000)
  const perDay = Math.max(1, Math.round(total / Math.max(1, dayCount)))
  return Array.from({ length: dayCount + 1 }, (_, i) => ({ date: format(addDays(start, i), 'MMM dd'), citations: perDay }))
}

export function SourcesTab({
  selectedTopic,
  selectedDateRange,
  customDateRange,
  selectedPlatform,
  currentTopic,
  workspaceId,
  topics,
  setSelectedTopic,
  handleDateRangeChange,
  setSelectedPlatform,
  primaryBrandDomain
}: SourcesTabProps) {
  const [mainTab, setMainTab] = useState<'sources' | 'mention-gap'>('sources')
  const [groupBy, setGroupBy] = useState<'url' | 'domain'>('url')
  const [brandFilter, setBrandFilter] = useState<'all' | 'own' | 'competitor'>('all')
  /*
   * Row filters: set in the Filter popover, shown as chips under the toolbar. They are deliberately
   * NOT the content-type / source-type selects in the page header: those scope the whole page,
   * including the charts, while these narrow the table only.
   */
  const [rowFilters, setRowFilters] = useState<ActiveFilter[]>([])

  const filterFields: FilterField[] = useMemo(() => [
    { key: 'domain', label: 'Domain', kind: 'text' },
    { key: 'title', label: 'Title or URL', kind: 'text' },
    { key: 'usedPercentage', label: 'Frequency', kind: 'number', unit: '%' },
    {
      key: 'mentionsBrand',
      label: 'Brand mentioned',
      kind: 'select',
      options: [
        { value: 'yes', label: 'Mentioned' },
        { value: 'no', label: 'Not mentioned' },
        { value: 'unknown', label: 'Not scanned yet' },
      ],
    },
  ], [])

  const filterSubToolbar = mainTab === 'sources' && rowFilters.length
    ? <ConditionChips fields={filterFields} filters={rowFilters} onChange={setRowFilters} />
    : null
  const [contentTypeFilter, setContentTypeFilter] = useState<string>('all')
  const [sourceTypeFilter, setSourceTypeFilter] = useState<string>('all')

  // Active brand from the brand picker (own by default; simulated brand when "Simulate" is on).
  const brandCtx = useBrandFilter()
  const simBrandDomain = brandCtx?.isSimulating ? (brandCtx.activeBrand?.domain || undefined) : undefined
  const effectiveBrandDomain = simBrandDomain || currentTopic?.primary_brand_domain || primaryBrandDomain

  // The window as calendar days, for the export, the drawers and the domain pages.
  const dateRange = useMemo(() => windowFor(selectedDateRange, customDateRange), [selectedDateRange, customDateRange])
  const wsId = workspaceId || currentTopic?.workspace_id
  const promptScope = usePromptScope(wsId)
  const sampleMode = useSampleMode()

  /*
   * One request for the whole tab: every domain with its daily series and pages. The small charts,
   * the domain chart, the metrics and the table all read it, and group-by, ownership and search are
   * answered from it in the browser.
   */
  const payloadArgs = {
    topicId: selectedTopic || 'all',
    dateRange: selectedDateRange,
    customDateRange,
    platform: selectedPlatform,
    workspaceId: wsId,
    contentTypeFilter,
    sourceTypeFilter,
    brandDomain: simBrandDomain,
  }
  const citationsQ = useQuery(citationsTabQuery({ ...payloadArgs, scope: promptScope, sampleMode: sampleMode }))
  const citationsData = citationsQ.data
  const loadingMetrics = citationsQ.isLoading
  const refreshing = citationsQ.isFetching && citationsQ.isPlaceholderData
  useViewTiming('ai-visibility-citations', citationsQ)
  const metrics = citationsData?.metrics || { totalSources: 0, sourcesMentioningBrand: 0 }

  // Left of the toolbar: which table you are looking at.
  const tableToolbar = (
    <SegmentedControl
      value={mainTab}
      onChange={setMainTab}
      options={[
        { value: 'sources', label: 'Sources' },
        { value: 'mention-gap', label: 'Mention Gap' },
      ]}
    />
  )

  // Right of the toolbar, with the search box, Export and Columns: how the table is scoped.
  const tableToolbarRight = mainTab === 'sources' ? (
    <>
      <ConditionFilter fields={filterFields} filters={rowFilters} onChange={setRowFilters} />
      <Select value={groupBy} onValueChange={(v) => setGroupBy(v as 'url' | 'domain')}>
        <SelectTrigger className="w-fit min-w-25 max-w-50"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="url">Group by URL</SelectItem>
          <SelectItem value="domain">Group by Domain</SelectItem>
        </SelectContent>
      </Select>
      <Select value={brandFilter} onValueChange={(v) => setBrandFilter(v as 'all' | 'own' | 'competitor')}>
        <SelectTrigger active={brandFilter !== 'all'} className="w-fit min-w-25 max-w-50"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All brands</SelectItem>
          <SelectItem value="own">Own brand</SelectItem>
          <SelectItem value="competitor">Competitors</SelectItem>
        </SelectContent>
      </Select>
    </>
  ) : null

  // The full source list as a server-streamed CSV, with the table's filters, so no row cap applies.
  const exportCsv = () => {
    const { start_date, end_date } = dateRange
    const params = new URLSearchParams({ start_date, end_date, export: 'csv' })
    if (wsId) params.set('workspace_id', wsId)
    if (selectedTopic && selectedTopic !== 'all') params.set('topic_id', selectedTopic)
    if (selectedPlatform && selectedPlatform !== 'all') params.set('model', selectedPlatform)
    if (brandFilter !== 'all') params.set('brand_filter', brandFilter)
    if (contentTypeFilter !== 'all') params.set('content_type', contentTypeFilter)
    if (sourceTypeFilter !== 'all') params.set('source_type', sourceTypeFilter)
    if (simBrandDomain) params.set('brand_domain', simBrandDomain)
    appendPromptScope(params, promptScope)
    window.open(`/api/ai-visibility/citations?${params.toString()}`, '_blank')
  }

  // The domain chart: the 100 most-used domains (the table below reads the same order), daily.
  const chartData = useMemo(() => {
    const rows = citationsData?.data ?? []
    if (!rows.length) return []
    return [...rows]
      .sort((a, b) => (b.usedPercentage ?? 0) - (a.usedPercentage ?? 0))
      .slice(0, 100)
      .map((citation) => ({
        domain: citation.domain,
        totalCitations: citation.totalCitations ?? 0,
        usedPercentage: citation.usedPercentage ?? 0,
        dailyData: citation.dailyData?.length
          ? citation.dailyData.map((d: { date: string; citations: number }) => ({ date: format(new Date(d.date), 'MMM dd'), citations: d.citations }))
          : evenSeries(citation.totalCitations ?? 0, dateRange),
      }))
  }, [citationsData, dateRange])

  return (
    <div>
      <div className="sticky top-0 z-20 bg-background px-gutter pt-page-top pb-4">
        <div className="flex items-center justify-between gap-6">
          <div className="flex flex-wrap items-center gap-3">
            <BrandPickerConnected />
            <TopicMultiSelect topics={topics} value={selectedTopic || 'all'} onChange={setSelectedTopic} />
            <TagMultiSelect />
            <BrandingMultiSelect />
            <IntentMultiSelect />
            <PlatformMultiSelect value={selectedPlatform} onChange={setSelectedPlatform} />

            <Select value={contentTypeFilter} onValueChange={setContentTypeFilter}>
              <SelectTrigger active={contentTypeFilter !== 'all'} className="w-fit min-w-25 max-w-50">
                <SelectValue placeholder="Content Type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Content Types</SelectItem>
                <SelectItem value="how-to">How-to</SelectItem>
                <SelectItem value="review">Review</SelectItem>
                <SelectItem value="comparison">Comparison</SelectItem>
                <SelectItem value="listicle">Listicle</SelectItem>
                <SelectItem value="video">Video</SelectItem>
                <SelectItem value="docs">Documentation</SelectItem>
                <SelectItem value="news">News</SelectItem>
                <SelectItem value="product">Product Page</SelectItem>
                <SelectItem value="forum">Forum</SelectItem>
                <SelectItem value="case-study">Case Study</SelectItem>
                <SelectItem value="research">Research</SelectItem>
                <SelectItem value="other">Other</SelectItem>
              </SelectContent>
            </Select>

            <Select value={sourceTypeFilter} onValueChange={setSourceTypeFilter}>
              <SelectTrigger active={sourceTypeFilter !== 'all'} className="w-fit min-w-25 max-w-50">
                <SelectValue placeholder="Source Type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Source Types</SelectItem>
                <SelectItem value="blog">Blog</SelectItem>
                <SelectItem value="reddit">Reddit</SelectItem>
                <SelectItem value="youtube">YouTube</SelectItem>
                <SelectItem value="corporate">Corporate</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="github">GitHub</SelectItem>
                <SelectItem value="news">News Site</SelectItem>
                <SelectItem value="academic">Academic</SelectItem>
                <SelectItem value="government">Government</SelectItem>
                <SelectItem value="wiki">Wiki</SelectItem>
                <SelectItem value="linkedin">LinkedIn</SelectItem>
                <SelectItem value="x-twitter">X (Twitter)</SelectItem>
                <SelectItem value="other">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <DateRangePicker
              value={selectedDateRange}
              onChange={handleDateRangeChange}
              customDateRange={customDateRange}
              className="w-auto"
            />
          </div>
        </div>
      </div>

      <PageBody className="pt-0">
        <Refreshing active={refreshing} className="flex flex-col gap-section">
          <CitationsSmallCharts
            ownerCounts={metrics.ownerCounts}
            contentTypeCounts={metrics.contentTypeCounts}
            sourceTypeCounts={metrics.sourceTypeCounts}
            loading={loadingMetrics}
          />

          <CitationsChartWithDomains
            data={chartData}
            loading={loadingMetrics}
          />
        </Refreshing>

        {/* The Sources / Mention Gap switch and the Sources selects render inside the table's
            toolbar, so one row carries the tabs, the filters, the search and Export. */}
        {mainTab === 'mention-gap' ? (
          <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            {tableToolbar}
            {tableToolbarRight}
          </div>
          <MissingMentionsTable
            selectedTopic={selectedTopic || 'all'}
            dateRange={dateRange}
            selectedModel={selectedPlatform}
            workspaceId={wsId}
          />
          </div>
        ) : (
          <NestedCitationsTable
            payload={citationsData}
            loading={loadingMetrics}
            refreshing={refreshing}
            args={payloadArgs}
            selectedTopic={selectedTopic || 'all'}
            dateRange={dateRange}
            selectedModel={selectedPlatform}
            toolbar={tableToolbar}
            toolbarRight={tableToolbarRight}
            subToolbar={filterSubToolbar}
            rowFilters={rowFilters}
            onExport={exportCsv}
            primaryBrandDomain={effectiveBrandDomain}
            subTab={groupBy === 'domain' ? 'all-sources' : 'all-urls'}
            brandFilter={brandFilter}
            workspaceId={wsId}
          />
        )}
      </PageBody>
    </div>
  )
}

