'use client'

import React, { useMemo } from 'react'
import { subDays } from 'date-fns'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { PageToolbar } from '@/components/ui/page'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TopicMultiSelect, PlatformMultiSelect, TagMultiSelect, BrandingMultiSelect, IntentMultiSelect } from '@/components/ai-visibility/AIVisibilityFilters'
import { useTopics } from '@/hooks/useAIVisibilityData'
import { useShoppingStore } from '@/stores/shopping-store'
import { useWorkspaceStore } from '@/stores/workspace-store'
import type { ShoppingFilters } from '@/hooks/useShoppingData'

/** The Shopping filters as the data hooks take them, from the shared store. */
export function useShoppingFilters(): ShoppingFilters {
  const { currentWorkspace } = useWorkspaceStore()
  const { topic, platform, dateRange, customRange, granularity } = useShoppingStore()
  return useMemo(() => {
    let startDate: Date, endDate: Date
    if (customRange?.from && customRange?.to) { startDate = customRange.from; endDate = customRange.to }
    else { endDate = new Date(); startDate = subDays(endDate, parseInt(dateRange) || 30) }
    return { workspaceId: currentWorkspace?.id, startDate, endDate, topicId: topic, platform, granularity }
  }, [currentWorkspace?.id, topic, platform, dateRange, customRange, granularity])
}

/**
 * The bar above every Shopping view: topics, platforms and the chart grain on the left, the tab's
 * actions and dates on the right. `topics={false}` drops the topic picker where a rail scopes topics
 * instead (Prompts), and `grain={false}` the grain where nothing is charted over time.
 */
export function ShoppingToolbar({ topics = true, grain = true, actions }: { topics?: boolean; grain?: boolean; actions?: React.ReactNode }) {
  const { currentWorkspace } = useWorkspaceStore()
  const s = useShoppingStore()
  const { data: topicsData } = useTopics(currentWorkspace?.id || '')
  const topicList = (topicsData?.data || []) as { id: string; name: string }[]
  return (
    <PageToolbar
      date={
        <>
          {actions}
          <DateRangePicker
            value={s.dateRange}
            onChange={(v, custom) => s.setDateRange(v, custom)}
            customDateRange={s.customRange}
            className="w-auto"
          />
        </>
      }
    >
      {topics && <TopicMultiSelect topics={topicList} value={s.topic} onChange={s.setTopic} />}
      <TagMultiSelect workspaceId={currentWorkspace?.id} />
      <BrandingMultiSelect workspaceId={currentWorkspace?.id} />
      <IntentMultiSelect workspaceId={currentWorkspace?.id} />
      <PlatformMultiSelect value={s.platform} onChange={s.setPlatform} />
      {grain && (
        <Select value={s.granularity} onValueChange={s.setGranularity}>
          <SelectTrigger className="w-27.5"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="day">Daily</SelectItem>
            <SelectItem value="week">Weekly</SelectItem>
            <SelectItem value="month">Monthly</SelectItem>
          </SelectContent>
        </Select>
      )}
    </PageToolbar>
  )
}
