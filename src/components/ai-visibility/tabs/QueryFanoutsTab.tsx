'use client'
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { DateRange } from 'react-day-picker'
import { PageBody } from '@/components/ui/page'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { SegmentedControl } from '@/components/ui/segmented'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { usePromptScope, windowFor } from '@/hooks/useAIVisibilityData'
import { useBrandFilter, BrandPickerConnected } from '../BrandFilterContext'
import { TopicMultiSelect, PlatformMultiSelect, TagMultiSelect, BrandingMultiSelect, IntentMultiSelect } from '../AIVisibilityFilters'
import { useSampleMode } from '@/lib/edition/sample'
import { FanoutSummary } from '../FanoutSummary'
import { fanoutListQuery, type FanoutByPrompt, type FanoutByQuery } from '../fanout-queries'
import { FanoutQueryTable } from '../fanouts/FanoutQueryTable'
import { FanoutPromptTable } from '../fanouts/FanoutPromptTable'
import { useViewTiming } from '../use-view-timing'

interface QueryFanoutsTabProps {
  selectedTopic: string | null
  selectedDateRange: string
  customDateRange?: DateRange
  selectedPlatform: string
  topics: { id: string; name: string }[]
  setSelectedTopic: (topic: string) => void
  handleDateRangeChange: (value: string, customRange?: DateRange) => void
  setSelectedPlatform: (platform: string) => void
  /** Passed with the other tabs' shared props; not used here. */
  getPlatformLogo: (model: string) => string
}

export function QueryFanoutsTab({
  selectedTopic,
  selectedDateRange,
  customDateRange,
  selectedPlatform,
  topics,
  setSelectedTopic,
  handleDateRangeChange,
  setSelectedPlatform,
}: QueryFanoutsTabProps) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const sampleMode = useSampleMode()
  const promptScope = usePromptScope(workspaceId)

  const [groupBy, setGroupBy] = useState<'query' | 'prompt'>('prompt')
  const dateParams = useMemo(() => windowFor(selectedDateRange, customDateRange), [selectedDateRange, customDateRange])

  // Active brand from the brand picker: own by default; the simulated brand drives the visibility metric.
  const brandCtx = useBrandFilter()
  const simBrandDomain = brandCtx?.isSimulating ? (brandCtx.activeBrand?.domain || undefined) : undefined

  const mainQuery = useQuery(fanoutListQuery({
    workspaceId, groupBy, win: dateParams, topicId: selectedTopic, platform: selectedPlatform,
    brandDomain: simBrandDomain, scope: promptScope, sampleMode: sampleMode,
  }))
  const { data: mainData, isLoading, error } = mainQuery
  const refreshing = mainQuery.isFetching && mainQuery.isPlaceholderData
  useViewTiming('ai-visibility-fanouts', mainQuery)

  const rows: (FanoutByQuery | FanoutByPrompt)[] = mainData?.data || []

  return (
    <div>
      <div className="sticky top-0 z-20 bg-background px-gutter pt-page-top pb-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          {/* Brand picker, then By Prompt / By Query in place of a title */}
          <div className="flex flex-wrap items-center gap-3">
            <BrandPickerConnected />
            <SegmentedControl
              value={groupBy}
              onChange={setGroupBy}
              options={[
                { value: 'prompt', label: 'By Prompt' },
                { value: 'query', label: 'By Query' },
              ]}
            />
            <TopicMultiSelect topics={topics} value={selectedTopic || 'all'} onChange={setSelectedTopic} />
            <TagMultiSelect />
            <BrandingMultiSelect />
            <IntentMultiSelect />
            <PlatformMultiSelect value={selectedPlatform} onChange={setSelectedPlatform} />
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
        <FanoutSummary
          workspaceId={workspaceId}
          topicId={selectedTopic}
          selectedPlatform={selectedPlatform}
          dateParams={dateParams}
        />

      <div>
        {/* The table owns both the loading skeleton and the no-rows state, so the toolbar and the
            column headers stay put while the rows arrive instead of the whole block swapping out. */}
        {error ? (
          <ErrorState message={error.message} />
        ) : groupBy === 'query' ? (
          <FanoutQueryTable
            rows={rows as FanoutByQuery[]}
            loading={isLoading}
            refreshing={refreshing}
            workspaceId={workspaceId || ''}
            dateParams={dateParams}
            selectedPlatform={selectedPlatform}
          />
        ) : (
          <FanoutPromptTable
            rows={rows as FanoutByPrompt[]}
            loading={isLoading}
            refreshing={refreshing}
            workspaceId={workspaceId || ''}
            dateParams={dateParams}
            selectedPlatform={selectedPlatform}
          />
        )}
      </div>
      </PageBody>
    </div>
  )
}

/*
 * A failed fetch is an alert, not an empty state: an empty state says "working, nothing to show",
 * and the reader could not tell the two apart if they looked the same.
 */
function ErrorState({ message }: { message: string }) {
  return (
    <Alert tone="danger">
      <ExclamationTriangleIcon />
      <AlertTitle>Could not load fan-out queries</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}
