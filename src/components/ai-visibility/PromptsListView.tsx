'use client'

import React, { useMemo } from 'react'
import { PromptsDataTable, type PromptRow, type PromptGroupBy } from './prompts/PromptsDataTable'
import { usePromptMetrics } from '@/hooks/useAIVisibilityData'
import { useSampleMode } from '@/lib/edition/sample'
import { useBrandFilter } from './BrandFilterContext'
import { useViewTiming } from './use-view-timing'
import type { SectionTopic } from './section-topic'

type Num = number | null | undefined

/**
 * A prompt as /api/ai-visibility/prompts returns it, or a sample answer's row. The metric names differ
 * between the live route (avg_rank, execution_count) and the fixtures (avg_rank_30d, total_executions_30d).
 */
export interface PromptSourceRow {
  id?: string; prompt_id?: string; prompt_text: string; topic_id: string
  ai_topics?: { id: string; name: string } | null
  top_brands?: PromptRow['topBrands']
  visibility_score?: Num; avg_visibility_30d?: Num; visibility?: Num
  avg_sentiment?: Num; avg_sentiment_30d?: Num; sentiment?: Num; topic_sentiment?: Num
  avg_rank?: Num; avg_rank_30d?: Num; avgPosition?: Num
  citation_share_30d?: Num
  execution_count?: Num; total_executions?: Num; total_executions_30d?: Num
  mention_rate?: Num; mention_rate_30d?: Num; relevancy?: Num
  next_run_at?: string | null; enabled?: boolean
  country?: string | null; countries?: string[] | null
  share_of_voice?: Num; web_search_rate?: Num
  own_brand_mentions?: Num; all_brand_mentions?: Num; primary_brand_mentions?: Num
  fanout_executions?: Num; reporting_executions?: Num
  prev_own_brand_mentions?: Num; prev_all_brand_mentions?: Num; prev_brand_mentions?: Num
  prev_executions?: Num; prev_fanout_executions?: Num; prev_reporting_executions?: Num
  changes?: PromptRow['changes']
  tag_ids?: string[] | null
  branding?: string | null; branding_source?: PromptRow['branding_source']
  intent?: string | null; intent_source?: PromptRow['intent_source']
}

interface PromptsListViewProps {
  selectedTopic: string
  selectedDateRange: string
  selectedModel: string
  workspaceId?: string | null
  customDateRange?: { from?: Date; to?: Date }
  /** The section's topics: names for sample rows, which carry no joined topic. */
  topics?: SectionTopic[]
  onPromptClick?: (prompt: PromptRow) => void
  /** The pointer rested on a prompt row: warm its drawer. */
  onPromptIntent?: (prompt: PromptRow) => void
  /** Rendered in the table's own toolbar, so the page has one control row rather than two. */
  toolbar?: React.ReactNode
  toolbarRight?: React.ReactNode
  groupBy?: PromptGroupBy
  onGroupByChange?: (next: PromptGroupBy) => void
  /** Reports the per-topic prompt counts back to the rail. */
}

export function PromptsListView({
  selectedTopic,
  selectedDateRange,
  selectedModel,
  workspaceId,
  customDateRange,
  topics,
  onPromptClick,
  onPromptIntent,
  toolbar,
  toolbarRight,
  groupBy,
  onGroupByChange,
}: PromptsListViewProps) {
  const sampleMode = useSampleMode()
  // Active brand (own by default; the simulated brand when "Simulate" is on): drives per-prompt metrics.
  const brandFilter = useBrandFilter()
  const activeBrandDomain = brandFilter?.isSimulating ? (brandFilter.activeBrand?.domain || undefined) : undefined

  /*
   * Every prompt in the workspace, once. The topic rail narrows these rows here: a prompt's metrics
   * do not change with which topics are on screen, so picking a topic needs no request.
   */
  const query = usePromptMetrics({
    workspaceId, dateRange: selectedDateRange, customDateRange, platform: selectedModel, brandDomain: activeBrandDomain,
  })
  const { data: promptsData, isLoading } = query
  const refreshing = query.isFetching && query.isPlaceholderData
  useViewTiming('ai-visibility-prompts', query)

  const topicFilter = useMemo(
    () => (selectedTopic && selectedTopic !== 'all' ? new Set(selectedTopic.split(',').filter(Boolean)) : null),
    [selectedTopic],
  )

  const tableData = useMemo((): PromptRow[] => {
    const all: PromptSourceRow[] = promptsData?.data || []
    const prompts = topicFilter ? all.filter((p) => topicFilter.has(p.topic_id)) : all

    return prompts.map((prompt) => {
      // Sample rows carry no joined topic, so they take it from the section's topics.
      const listedTopic = (topics || []).find((t) => t.id === prompt.topic_id)
      const topic = sampleMode ? listedTopic : (prompt.ai_topics || listedTopic)

      let topBrands: PromptRow['topBrands']
      if (sampleMode && listedTopic) {
        topBrands = [
          { name: listedTopic.primary_brand || listedTopic.name, domain: listedTopic.primary_brand_domain ?? undefined },
          ...(listedTopic.competitor_brands || []).slice(0, 4),
        ]
      } else {
        topBrands = prompt.top_brands || []
      }

      return {
        id: prompt.id || prompt.prompt_id || '',
        prompt_text: prompt.prompt_text,
        topic_id: prompt.topic_id,
        topic_name: topic?.name || 'Unknown Topic',
        visibility: prompt.visibility_score || prompt.avg_visibility_30d || prompt.visibility || 0,
        sentiment: prompt.avg_sentiment !== undefined && prompt.avg_sentiment !== null ? prompt.avg_sentiment : (prompt.avg_sentiment_30d !== undefined ? prompt.avg_sentiment_30d : (prompt.sentiment || null)),
        topic_sentiment: prompt.topic_sentiment !== undefined ? prompt.topic_sentiment : null,
        avgPosition: prompt.avg_rank !== undefined && prompt.avg_rank !== null ? prompt.avg_rank : (prompt.avg_rank_30d !== undefined ? prompt.avg_rank_30d : (prompt.avgPosition || null)),
        citationShare: prompt.citation_share_30d !== undefined ? prompt.citation_share_30d : null,
        totalExecutions: prompt.execution_count || prompt.total_executions || prompt.total_executions_30d || 0,
        topBrands,
        relevancy: prompt.mention_rate || prompt.mention_rate_30d || prompt.relevancy || 0,
        next_run_at: prompt.next_run_at || null,
        enabled: prompt.enabled !== undefined ? prompt.enabled : true,
        country: prompt.country || (prompt.countries?.[0] ?? null),
        shareOfVoice: prompt.share_of_voice ?? 0,
        webSearchRate: prompt.web_search_rate ?? null,
        // Raw counts, kept so the topic view can aggregate exactly.
        ownMentions: prompt.own_brand_mentions ?? 0,
        allMentions: prompt.all_brand_mentions ?? 0,
        fanoutExecutions: prompt.fanout_executions ?? 0,
        reportingExecutions: prompt.reporting_executions ?? 0,
        brandMentions: prompt.primary_brand_mentions ?? 0,
        // Previous-window counts, so a topic row can rebuild its own deltas exactly.
        prevOwnMentions: prompt.prev_own_brand_mentions ?? 0,
        prevAllMentions: prompt.prev_all_brand_mentions ?? 0,
        prevBrandMentions: prompt.prev_brand_mentions ?? 0,
        prevExecutions: prompt.prev_executions ?? 0,
        prevFanoutExecutions: prompt.prev_fanout_executions ?? 0,
        prevReportingExecutions: prompt.prev_reporting_executions ?? 0,
        changes: prompt.changes ?? null,
        tag_ids: prompt.tag_ids ?? [],
        branding: prompt.branding ?? null,
        branding_source: prompt.branding_source ?? null,
        intent: prompt.intent ?? null,
        intent_source: prompt.intent_source ?? null,
      }
    })
  }, [promptsData, sampleMode, topicFilter, topics])

  return (
    <PromptsDataTable
      rows={tableData}
      loading={isLoading}
      refreshing={refreshing}
      onPromptIntent={onPromptIntent}
      toolbar={toolbar}
      toolbarRight={toolbarRight}
      groupBy={groupBy}
      onGroupByChange={onGroupByChange}
      onPromptClick={onPromptClick}
      workspaceId={workspaceId}
    />
  )
}
