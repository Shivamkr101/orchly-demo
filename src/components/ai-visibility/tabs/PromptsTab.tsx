'use client'
import React, { useState, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { PromptsListView } from '../PromptsListView'
import { TopicSidebar } from '../TopicSidebar'
import { TopicDialog, type TopicDialogTopic } from '../TopicDialog'
import type { PromptGroupBy } from '../prompts/PromptsDataTable'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { DateRange } from 'react-day-picker'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { useSampleMode } from '@/lib/edition/sample'
import { AddPromptsMenu } from '../discovery/AddPromptsMenu'
import { PromptDrawer, prefetchPromptDrawer } from '../PromptDrawer'
import { PresetHoverPrefetch } from '../hover-intent'
import { promptMetricsQuery, readPromptScope } from '@/hooks/useAIVisibilityData'
import { useBrandFilter } from '../BrandFilterContext'
import { BrandPickerConnected } from '../BrandFilterContext'
import { PlatformMultiSelect, TagMultiSelect, BrandingMultiSelect, IntentMultiSelect } from '../AIVisibilityFilters'
import type { PromptRow } from '../prompts/PromptsDataTable'
import type { SectionTopic } from '../section-topic'

interface PromptsTabProps {
  selectedTopic: string | null
  selectedDateRange: string
  customDateRange?: DateRange
  selectedPlatform: string
  topics: SectionTopic[]
  /** True while the topics query is in flight, so the rail shows its skeleton, not "No topics yet". */
  topicsLoading?: boolean
  setSelectedTopic: (topic: string) => void
  handleDateRangeChange: (value: string, customRange?: DateRange) => void
  setSelectedPlatform: (platform: string) => void
}

export function PromptsTab({
  selectedTopic,
  selectedDateRange,
  customDateRange,
  selectedPlatform,
  topics,
  topicsLoading,
  setSelectedTopic,
  handleDateRangeChange,
  setSelectedPlatform,
}: PromptsTabProps) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const sampleMode = useSampleMode()
  const queryClient = useQueryClient()
  const brandFilter = useBrandFilter()
  const simBrandDomain = brandFilter?.isSimulating ? (brandFilter.activeBrand?.domain || undefined) : undefined
  const [groupBy, setGroupBy] = useState<PromptGroupBy>('prompt')
  // Topics are created and renamed in the shared dialog, without a trip to Settings.
  const [topicDialogOpen, setTopicDialogOpen] = useState(false)
  const [editingTopic, setEditingTopic] = useState<TopicDialogTopic | null>(null)
  const [selectedPrompt, setSelectedPrompt] = useState<PromptRow | null>(null)
  /*
   * Counts come from the topics endpoint, which counts every prompt in the topic, not from the loaded
   * rows: those hold only the selected topic's prompts, and the rail orders by count.
   */
  const sidebarTopics = useMemo(
    () => (topics || []).map((t) => ({ id: t.id, name: t.name, promptCount: t.prompt_count ?? 0 })),
    [topics],
  )
  // Every prompt belongs to a topic, so this is the true total rather than the loaded-row count.
  const totalPrompts = useMemo(
    () => sidebarTopics.reduce((sum, t) => sum + (t.promptCount || 0), 0),
    [sidebarTopics],
  )

  // Resting on a row warms its drawer: the trend and the first page of answers.
  const warmPrompt = (prompt: PromptRow) => prefetchPromptDrawer(queryClient, prompt, {
    workspaceId, dateRange: selectedDateRange, customDateRange, platform: selectedPlatform, sampleMode: sampleMode,
  })
  // Resting on a date preset fetches that range's table.
  const warmRange = (value: string) => void queryClient.prefetchQuery(promptMetricsQuery({
    workspaceId, dateRange: value, platform: selectedPlatform, brandDomain: simBrandDomain,
    scope: readPromptScope(workspaceId, sampleMode), sampleMode: sampleMode,
  }))

  return (
    <div>
      <div className="sticky top-0 z-20 bg-background px-gutter pt-page-top pb-4">
        <div className="flex items-center justify-between gap-6">
          <div className="flex flex-wrap items-center gap-3">
            <BrandPickerConnected />
            <TagMultiSelect />
            <BrandingMultiSelect />
            <IntentMultiSelect />
            <PlatformMultiSelect value={selectedPlatform} onChange={setSelectedPlatform} />
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <PresetHoverPrefetch onPreset={warmRange}>
              <DateRangePicker
                value={selectedDateRange}
                onChange={handleDateRangeChange}
                customDateRange={customDateRange}
                className="w-auto shrink-0"
              />
            </PresetHoverPrefetch>
            <AddPromptsMenu
              topicId={selectedTopic && selectedTopic !== 'all' ? selectedTopic : null}
            />
          </div>
        </div>
      </div>

      {/* Stretched (the default), so the rail's border runs the table's full height. */}
      <div className="flex min-h-[70vh] gap-0 border-t border-border">
        <TopicSidebar
          topics={sidebarTopics}
          selectedTopic={selectedTopic || 'all'}
          onSelect={setSelectedTopic}
          loading={topicsLoading}
          totalCount={totalPrompts}
          newTopicLabel="Add"
          onNewTopic={() => { setEditingTopic(null); setTopicDialogOpen(true) }}
          onEditTopic={(t) => { setEditingTopic({ id: t.id, name: t.name }); setTopicDialogOpen(true) }}
        />
        <div className="min-w-0 flex-1 px-gutter pt-4 pb-section">
          <PromptsListView
            selectedTopic={selectedTopic || 'all'}
            selectedDateRange={selectedDateRange}
            customDateRange={customDateRange}
            selectedModel={selectedPlatform}
            workspaceId={workspaceId || null}
            topics={topics}
            onPromptClick={setSelectedPrompt}
            onPromptIntent={warmPrompt}
            groupBy={groupBy}
            onGroupByChange={setGroupBy}
          />
        </div>
      </div>

      <TopicDialog
        open={topicDialogOpen}
        onOpenChange={setTopicDialogOpen}
        workspaceId={workspaceId}
        topic={editingTopic}
        onSaved={() => queryClient.invalidateQueries({ queryKey: ['ai-topics'] })}
      />

      <PromptDrawer
        prompt={selectedPrompt}
        open={!!selectedPrompt}
        onClose={() => setSelectedPrompt(null)}
        selectedDateRange={selectedDateRange}
        selectedPlatform={selectedPlatform}
        onDateRangeChange={handleDateRangeChange}
        onPlatformChange={setSelectedPlatform}
        customDateRange={customDateRange}
      />
    </div>
  )
}

