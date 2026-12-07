'use client'

import React, { useMemo, useState } from 'react'
import { ShoppingPromptsTable, type ShoppingPromptGroupBy } from '../ShoppingPromptsTable'
import { PromptsTabSkeleton } from '../Skeletons'
import { useShoppingPrompts, isRefreshing, useViewTiming, PROMPTS_LIMIT, type ShoppingFilters, type ShoppingPromptApiRow } from '@/hooks/useShoppingData'
import { useTopics } from '@/hooks/useAIVisibilityData'
import { TopicSidebar } from '@/components/ai-visibility/TopicSidebar'
import { promptRail } from '@/lib/shopping/view'
import { EmptyState } from '@/components/ui/empty-state'
import { Button } from '@/components/ui/button'

/*
 * The same surface as AI Visibility's Prompts tab: the topic rail scopes the flat prompt table
 * beside it, and the table carries its own search, group-by and export. Only the metrics differ.
 *
 * Every prompt of the window is loaded once; the rail filters them in the browser, so picking a topic
 * costs nothing and every topic keeps its count. The rail's pick is this tab's own: it does not
 * change the topic filter the other tabs share.
 */
type PromptApiRow = ShoppingPromptApiRow

export function PromptsTab({ filters }: { filters: ShoppingFilters }) {
  const q = useShoppingPrompts(filters)
  useViewTiming('shopping-prompts', q)
  const { data, isLoading, isError, refetch } = q
  const { data: topicsData } = useTopics(filters.workspaceId || '')
  const topics = useMemo(() => (topicsData?.data || []) as { id: string; name: string }[], [topicsData])
  const [selectedTopic, setSelectedTopic] = useState('all')
  const [groupBy, setGroupBy] = useState<ShoppingPromptGroupBy>('prompt')

  const rows = useMemo(() => (data?.prompts ?? [] as PromptApiRow[]).map((p: PromptApiRow) => ({
    prompt_id: p.prompt_id,
    prompt_text: p.prompt_text,
    topic_id: p.topic_id,
    topic_name: p.topic_name,
    executions: p.executions ?? 0,
    shopping_executions: p.shopping_executions ?? 0,
    own_executions: p.own_executions ?? 0,
    product_total: p.product_total ?? 0,
    mode_rate: p.mode_rate ?? 0,
    visibility: p.visibility ?? 0,
    tag_ids: p.tag_ids ?? [],
    branding: p.branding ?? null,
    intent: p.intent ?? null,
  })), [data])

  /*
   * The rail: the topics the prompts in view are filed under, with their counts, then the
   * workspace's other topics at zero so the whole list is still there to pick from.
   */
  const railTopics = useMemo(() => promptRail(rows, topics), [topics, rows])
  const shown = useMemo(() => (selectedTopic === 'all' ? rows : rows.filter((r) => r.topic_id === selectedTopic)), [rows, selectedTopic])

  if (isLoading && rows.length === 0) return <PromptsTabSkeleton />
  // A failed load is not "no prompts": say so, with a way to try again.
  if (isError && rows.length === 0) {
    return (
      <EmptyState
        variant="section"
        art="table"
        title="Couldn't load shopping prompts"
        description="Something went wrong fetching this view."
        action={<Button variant="secondary" size="sm" onClick={() => refetch()}>Retry</Button>}
      />
    )
  }

  return (
    <div className="flex min-h-[70vh] gap-0 border-t border-border">
      <TopicSidebar
        topics={railTopics}
        selectedTopic={selectedTopic}
        onSelect={setSelectedTopic}
        totalCount={rows.length}
      />
      <div className="min-w-0 flex-1 px-gutter pt-4 pb-section">
        {data?.truncated && <p className="pb-2 text-xs text-muted-foreground">Showing the top {PROMPTS_LIMIT.toLocaleString()} prompts</p>}
        <ShoppingPromptsTable data={shown} loading={isLoading} refreshing={isRefreshing(q)} groupBy={groupBy} onGroupByChange={setGroupBy} workspaceId={filters.workspaceId} />
      </div>
    </div>
  )
}
