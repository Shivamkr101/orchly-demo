'use client'

import React from 'react'
import { PageBody } from '@/components/ui/page'
import { TopicMultiSelect, PlatformMultiSelect, TagMultiSelect, BrandingMultiSelect, IntentMultiSelect } from '../AIVisibilityFilters'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { DateRange } from 'react-day-picker'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { PerformanceMatrix } from '../PerformanceMatrix'
import { TopVisibleBrands } from '../TopVisibleBrands'
import { useBrandRankings } from '@/hooks/useAIVisibilityData'
import { useViewTiming } from '../use-view-timing'
import type { SectionTopic } from '../section-topic'

interface ComparisonTabProps {
  selectedTopic: string | null
  selectedDateRange: string
  customDateRange?: DateRange
  selectedPlatform: string
  topics: SectionTopic[]
  setSelectedTopic: (topic: string) => void
  handleDateRangeChange: (value: string, customRange?: DateRange) => void
  setSelectedPlatform: (platform: string) => void
}

/*
 * Competitors: the filters, then the two brand-comparison cards. Each card switches between topic,
 * platform and prompt on its own, as it does on the Overview, and both read one cached payload.
 */
export function ComparisonTab({
  selectedTopic,
  selectedDateRange,
  customDateRange,
  selectedPlatform,
  topics,
  setSelectedTopic,
  handleDateRangeChange,
  setSelectedPlatform,
}: ComparisonTabProps) {
  const currentWorkspace = useWorkspaceStore((s) => s.currentWorkspace)
  // The cards' shared payload (one request for both cards and all three dimensions), for the timing.
  const rankings = useBrandRankings('platform', selectedTopic, currentWorkspace?.id || null, selectedDateRange, selectedPlatform, customDateRange)
  useViewTiming('ai-visibility-competitors', rankings)
  const filters = {
    workspaceId: currentWorkspace?.id,
    selectedTopic,
    selectedDateRange,
    customDateRange,
    selectedPlatform,
  }

  return (
    <div className="min-w-0">
      <div className="sticky top-0 z-20 bg-background px-gutter pt-page-top pb-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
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

      <PageBody className="min-w-0 pt-0">
        <PerformanceMatrix {...filters} />
        <TopVisibleBrands {...filters} />
      </PageBody>
    </div>
  )
}
