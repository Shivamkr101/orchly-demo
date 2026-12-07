'use client'

import React, { useEffect, useMemo, useRef } from 'react'
import dynamic from 'next/dynamic'
import { useParams, usePathname, useSearchParams } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import type { DateRange } from 'react-day-picker'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { PageBody, PageToolbar } from '@/components/ui/page'
import { CardLoader } from '@/components/ui/loading'
import { Button } from '@/components/ui/button'
import { usePageLayout } from '@/contexts/LayoutContext'
import { useAIVisibilityStore } from '@/stores/ai-visibility-store'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { useSampleMode } from '@/lib/edition/sample'
import { getBrandFavicon } from '@/lib/favicon'
import { platformLogo } from '@/lib/platforms'
import { useTopics, useSectionBrands, useAIVisibilityExecutionStatus } from '@/hooks/useAIVisibilityData'
import { AIVisibilityBanner } from './AIVisibilityBanner'
import { AIVisibilityHeader } from './AIVisibilityHeader'
import { FirstRunState } from './FirstRunState'
import { type PickerBrand } from './BrandPicker'
import { BrandFilterProvider, BrandPickerConnected, type BrandFilterValue } from './BrandFilterContext'
import { TopicMultiSelect, PlatformMultiSelect, TagMultiSelect, BrandingMultiSelect, IntentMultiSelect } from './AIVisibilityFilters'
import { PresetHoverPrefetch } from './hover-intent'
import { OverviewTab } from './tabs/OverviewTab'
import { TAB_LOADERS, tabFromPath } from './tab-loaders'
import { brandParamFor, prefetchOverview } from './prefetch'
import type { SectionTopic } from './section-topic'

// Overview stays a static import: it is the default tab, so the common path renders without a
// second chunk fetch. The other tabs load on demand (and on a hover over their header tab).
const TabLoading = () => <PageBody><CardLoader lines={6} /></PageBody>
const PromptsTab = dynamic(() => TAB_LOADERS.prompts().then((m) => m.PromptsTab), { ssr: false, loading: TabLoading })
const SourcesTab = dynamic(() => TAB_LOADERS.citations().then((m) => m.SourcesTab), { ssr: false, loading: TabLoading })
const ComparisonTab = dynamic(() => TAB_LOADERS.competitors().then((m) => m.ComparisonTab), { ssr: false, loading: TabLoading })
const SettingsTab = dynamic(() => TAB_LOADERS.settings().then((m) => m.SettingsTab), { ssr: false, loading: TabLoading })
const PerceptionTab = dynamic(() => TAB_LOADERS.perception().then((m) => m.PerceptionTab), { ssr: false, loading: TabLoading })
const QueryFanoutsTab = dynamic(() => TAB_LOADERS['query-fanouts']().then((m) => m.QueryFanoutsTab), { ssr: false, loading: TabLoading })

/** Filters left, date right: the Overview's toolbar. A component of its own, so it never remounts. */
function OverviewFilters({ topics, topic, setTopic, platform, setPlatform, dateRange, customDateRange, setDate }: {
  topics: { id: string; name: string }[]
  topic: string
  setTopic: (v: string) => void
  platform: string
  setPlatform: (v: string) => void
  dateRange: string
  customDateRange?: DateRange
  setDate: (value: string, custom?: DateRange) => void
}) {
  const qc = useQueryClient()
  return (
    <PageToolbar
      date={
        // Resting on a preset fetches that range, so choosing it lands on numbers.
        <PresetHoverPrefetch onPreset={(value) => prefetchOverview(qc, { dateRange: value, customDateRange: undefined })}>
          <DateRangePicker value={dateRange} onChange={setDate} customDateRange={customDateRange} className="w-auto" />
        </PresetHoverPrefetch>
      }
    >
      {/* Brand picker: compare (checkboxes) + simulate (hover) any brand's view */}
      <BrandPickerConnected />
      <TopicMultiSelect topics={topics} value={topic} onChange={setTopic} />
      <TagMultiSelect />
      <BrandingMultiSelect />
      <IntentMultiSelect />
      <PlatformMultiSelect value={platform} onChange={setPlatform} />
    </PageToolbar>
  )
}

/**
 * The AI Visibility section, mounted once by `ai-visibility/layout.tsx`.
 *
 * It owns the header, the filters (in useAIVisibilityStore), the brand picker and the shared reads
 * (topics, brands, first-run status), and renders the tab named in the URL. The header switches
 * tabs with history.pushState, which Next syncs into usePathname without a server round trip, so a
 * tab switch swaps only the tab body: nothing remounts above it and every filter stays as it was.
 */
export function AIVisibilitySection({ children }: { children?: React.ReactNode }) {
  const pathname = usePathname()
  const workspaceSlug = useParams().workspaceSlug as string
  const tab = tabFromPath(pathname) ?? 'overview'
  usePageLayout({ activeTab: 'ai-visibility', secondHeader: <AIVisibilityHeader />, noTopPadding: true })

  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const sampleMode = useSampleMode()

  // The section root has no tab of its own: show Overview under its own URL, without a navigation.
  useEffect(() => {
    if (!workspaceSlug || tabFromPath(pathname)) return
    window.history.replaceState(null, '', `/${workspaceSlug}/ai-visibility/overview${window.location.search}`)
  }, [pathname, workspaceSlug])
  // The Sentiment tab became Perception (the score is on its Reputation view); keep old links working.
  useEffect(() => {
    if (tab === 'sentiment' && workspaceSlug) window.history.replaceState(null, '', `/${workspaceSlug}/ai-visibility/perception?view=reputation`)
  }, [tab, workspaceSlug])

  // A new tab starts at the top, as a new page would.
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }) }, [tab])

  // Filters: one copy for every tab, reset only when the workspace changes
  const filtersFor = useAIVisibilityStore((s) => s.workspaceId)
  const resetFor = useAIVisibilityStore((s) => s.resetFor)
  useEffect(() => { if (workspaceId && filtersFor !== workspaceId) resetFor(workspaceId) }, [workspaceId, filtersFor, resetFor])
  const selectedTopic = useAIVisibilityStore((s) => s.topic)
  const selectedDateRange = useAIVisibilityStore((s) => s.dateRange)
  const customDateRange = useAIVisibilityStore((s) => s.customDateRange)
  const selectedPlatform = useAIVisibilityStore((s) => s.platform)
  const simulated = useAIVisibilityStore((s) => s.simulated)
  const compare = useAIVisibilityStore((s) => s.compare)
  const setTopic = useAIVisibilityStore((s) => s.setTopic)
  const setPlatform = useAIVisibilityStore((s) => s.setPlatform)
  const setDate = useAIVisibilityStore((s) => s.setDate)
  const setSimulated = useAIVisibilityStore((s) => s.setSimulated)
  const setCompare = useAIVisibilityStore((s) => s.setCompare)

  /*
   * First run in progress? The banner runs the same query (react-query dedupes it), and an
   * established workspace pays nothing: `firstRun` is false once one execution has completed.
   *
   * `?preview_first_run=1` forces the first-run dashboard on a workspace that already has data (the
   * real state only exists for about half an hour after signup). Display-only and explicit. An
   * explicit preview wins outright, so the in-progress and failed states can be reviewed separately.
   * Sample mode always wins: it exists to show a populated product to someone with no data yet.
   */
  const { data: execStatus } = useAIVisibilityExecutionStatus(workspaceId)
  const searchParams = useSearchParams()
  const previewParam = searchParams?.get('preview_first_run')
  const previewFirstRun = previewParam === '1' || previewParam === 'failed'
  const firstRunFailed = previewParam ? previewParam === 'failed' : Boolean(execStatus?.hasFailedExecution)
  const firstRun =
    !sampleMode &&
    (Boolean(execStatus && execStatus.enabledPromptCount > 0 && !execStatus.hasCompletedExecution) || previewFirstRun)

  // Topics feed only the topic controls; no tab waits for them.
  const { data: topicsData, isLoading: topicsLoading } = useTopics(workspaceId || '')
  const topics = useMemo<SectionTopic[]>(() => topicsData?.data || [], [topicsData])
  const currentTopic = useMemo(
    () => (selectedTopic === 'all' ? null : topics.find((t) => t.id === selectedTopic)),
    [topics, selectedTopic],
  )

  // Universal brand selector: own brand (default) + competitors, from the canonical
  // workspace_brands registry. Used by every tab (any brand loads equally fast).
  const { data: brandRows } = useSectionBrands(workspaceId)
  const dropdownBrands = useMemo<PickerBrand[]>(() => (brandRows || [])
    .filter((b) => b != null && b.brand_name)
    .map((b) => ({ brand_name: b.brand_name, brand_domain: b.brand_domain, isPrimary: b.is_primary || false })), [brandRows])
  const ownBrand = useMemo(() => dropdownBrands.find((b) => b.isPrimary) || dropdownBrands[0] || null, [dropdownBrands])
  const ownBrandName = ownBrand?.brand_name || 'Your Brand'

  // The brand whose data is shown: the own brand, or a competitor while "simulating".
  const activeBrand = useMemo(
    () => simulated ?? (ownBrand ? { name: ownBrand.brand_name, domain: ownBrand.brand_domain ?? null } : null),
    [simulated, ownBrand],
  )
  const isSimulating = !!simulated?.name && simulated.name !== ownBrandName
  const compareBrands = useMemo(() => new Set(compare ?? (ownBrand ? [ownBrand.brand_name] : [])), [compare, ownBrand])

  // Shared across all tabs via context (so any tab can mount <BrandPickerConnected/>).
  const brandFilterValue = useMemo<BrandFilterValue>(() => ({
    brands: dropdownBrands,
    activeBrand,
    ownBrandName,
    compareBrands,
    isSimulating,
    toggleCompare: (name: string) => {
      const next = new Set(compareBrands)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      setCompare([...next])
    },
    simulate: (b: PickerBrand | null) => {
      setSimulated(b && b.brand_name !== ownBrandName ? { name: b.brand_name, domain: b.brand_domain ?? null } : null)
    },
  }), [dropdownBrands, activeBrand, ownBrandName, compareBrands, isSimulating, setCompare, setSimulated])

  /*
   * The analytics brand: 'primary' (the own brand, resolved by the server) unless simulating. The
   * own brand is never sent by name, so the brand list arriving never re-keys the heaviest request.
   */
  const brandParam = brandParamFor(isSimulating ? simulated : null)

  // The own brand for the cards' headings, from the topic (as before) or, until topics load, the brand list.
  const primaryBrandName: string | undefined = currentTopic?.primary_brand_name || topics[0]?.primary_brand_name || ownBrand?.brand_name || undefined
  const primaryBrandDomain: string | undefined = currentTopic?.primary_brand_domain || topics[0]?.primary_brand_domain || ownBrand?.brand_domain || undefined

  const shared = {
    selectedTopic,
    selectedDateRange,
    customDateRange,
    selectedPlatform,
    topics,
    setSelectedTopic: setTopic,
    handleDateRangeChange: setDate,
    setSelectedPlatform: setPlatform,
    getPlatformLogo: platformLogo,
  }

  /* The whole-page first-run state replaces every tab except Settings, which is how you
     configure the run in the first place. */
  const showFirstRun = firstRun && tab !== 'settings'

  return (
    <BrandFilterProvider value={brandFilterValue}>
    <div className="h-full flex flex-col">
      {/* Simulation banner: a persistent top bar OUTSIDE the scroll area, so it stays fixed on
          scroll across every tab and sits above each tab's own sticky filter row (no overlap). */}
      {isSimulating && tab !== 'settings' && (
        <div className="tone-blue flex shrink-0 items-center justify-between gap-3 border-b border-tone-ring bg-tone px-gutter py-2">
          <div className="flex min-w-0 items-center gap-2 text-sm text-tone-fg">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {activeBrand?.domain && <img src={getBrandFavicon(activeBrand.name, activeBrand.domain)} alt="" className="size-4 shrink-0 rounded-sm" />}
            <span className="truncate">Simulating the view for <span className="font-medium">{activeBrand?.name}</span>. Data reflects this brand.</span>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setSimulated(null)}>Exit simulation</Button>
        </div>
      )}

      {/* Scrollable content */}
      <div ref={scroller} className="flex-1 min-h-0 overflow-auto flex flex-col">
      {/* First-run banner. Suppressed while the full-page first-run state is showing: the centred
          state already says all of this. */}
      {!firstRun && <AIVisibilityBanner workspaceId={workspaceId} />}

      {/* Filters row: only on Overview; other tabs render their own. Kept during first run: the
          brand and date controls are the page's orientation. */}
      {tab === 'overview' && (
        <OverviewFilters
          topics={topics}
          topic={selectedTopic}
          setTopic={setTopic}
          platform={selectedPlatform}
          setPlatform={setPlatform}
          dateRange={selectedDateRange}
          customDateRange={customDateRange}
          setDate={setDate}
        />
      )}

      {/* Tab content. While the first run is still going, every tab but Settings shows the
          first-run state instead of its widgets: zeros read as "you scored nothing" rather than
          "we have not looked yet". Only a flex column while that state shows, so it can centre in
          the remaining height; the tabs keep plain block flow. */}
      <div className={`flex-1 min-w-0${showFirstRun ? ' flex flex-col' : ''}`}>
        {showFirstRun ? (
          <FirstRunState failed={firstRunFailed} workspaceId={workspaceId} workspaceSlug={workspaceSlug} />
        ) : (
        <>
        {tab === 'overview' && (
          <OverviewTab
            selectedTopic={selectedTopic}
            selectedDateRange={selectedDateRange}
            customDateRange={customDateRange}
            selectedPlatform={selectedPlatform}
            currentTopic={currentTopic}
            workspaceId={workspaceId}
            primaryBrandName={primaryBrandName}
            primaryBrandDomain={primaryBrandDomain}
            brandParam={brandParam}
            compareBrands={compareBrands}
          />
        )}

        {tab === 'prompts' && <PromptsTab {...shared} topicsLoading={topicsLoading} />}

        {tab === 'citations' && (
          <SourcesTab {...shared} currentTopic={currentTopic} workspaceId={workspaceId} primaryBrandDomain={primaryBrandDomain} />
        )}

        {tab === 'competitors' && <ComparisonTab {...shared} />}

        {tab === 'perception' && (
          <PerceptionTab
            selectedPlatform={selectedPlatform}
            setSelectedPlatform={setPlatform}
            selectedDateRange={selectedDateRange}
            customDateRange={customDateRange}
            handleDateRangeChange={setDate}
          />
        )}

        {tab === 'query-fanouts' && <QueryFanoutsTab {...shared} />}

        {tab === 'settings' && <SettingsTab />}
        </>
        )}
      </div>
      </div>
      {children}
    </div>
    </BrandFilterProvider>
  )
}
