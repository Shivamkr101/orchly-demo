'use client'
import { BoltIcon } from '@heroicons/react/24/outline'
import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PageBody } from '@/components/ui/page'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { toast } from '@/components/ui/toast'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { CircularProgress } from '@/components/ui/circular-progress'
import { InfoTip } from '@/components/ui/info-tip'
import { SegmentedControl } from '@/components/ui/segmented'
import { cn } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'
import { BASE_PLATFORMS } from '@/lib/entitlements/platforms'
import { useTopics, usePromptList, promptLimitsQuery } from '@/hooks/useAIVisibilityData'
import { refreshSubscriptionData } from '@/hooks/useSubscriptionData'
import { useViewTiming } from '../use-view-timing'
import { TopicSidebar } from '../TopicSidebar'
import { TopicDialog } from '../TopicDialog'
import { PerceptionSettings } from '../perception/PerceptionSettings'
import { PerceptionPromptsView } from '../perception/PerceptionPromptsView'
import { PromptSettingsTable } from '../prompts/PromptSettingsTable'
import { AddPromptsMenu } from '../discovery/AddPromptsMenu'
import { PromptDialog } from './PromptDialog'
import { AVAILABLE_MODELS, type PromptForm, type SettingsPrompt, type SettingsTopic } from './prompt-options'

const EMPTY_FORM: PromptForm = { topic_id: '', prompt_text: '', priority: 1, country: 'US', target_models: [] }

/**
 * The Topics & Prompts section. It stays mounted while another section is shown (`active` false),
 * so the chosen topic and prompt set survive switching sections.
 */
export function TopicsPromptsSection({ workspaceId, workspaceSlug, sampleMode, active, initialTopicId, initialPromptSet }: {
  workspaceId: string | undefined
  workspaceSlug: string | undefined
  sampleMode: boolean
  active: boolean
  initialTopicId: string
  initialPromptSet: 'tracking' | 'perception'
}) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()

  const [showTopicDialog, setShowTopicDialog] = useState(false)
  const [editingTopic, setEditingTopic] = useState<SettingsTopic | null>(null)
  const [selectedTopicId, setSelectedTopicId] = useState<string>(initialTopicId)
  // Tracked prompts (daily, count toward the limit) and perception prompts (weekly, free) are two
  // sets with different jobs, so the section switches between them rather than mixing one table.
  const [promptSet, setPromptSet] = useState<'tracking' | 'perception'>(initialPromptSet)
  const [showPromptDialog, setShowPromptDialog] = useState(false)
  const [editingPrompt, setEditingPrompt] = useState<SettingsPrompt | null>(null)
  // target_models is filled from the plan's allowed models once they load.
  const [promptForm, setPromptForm] = useState<PromptForm>(EMPTY_FORM)
  const [runningAll, setRunningAll] = useState(false)
  const [executingPromptId, setExecutingPromptId] = useState<string | null>(null)

  // Count-based, not credit-based: the shared ['prompt-limits', ws] query, which every prompt write
  // below invalidates.
  const { data: promptLimitsData } = useQuery(promptLimitsQuery(workspaceId))
  const promptLimits = promptLimitsData ?? null
  const allowedModels = promptLimits?.allowed_models || [...BASE_PLATFORMS]
  const invalidateLimits = () => queryClient.invalidateQueries({ queryKey: ['prompt-limits'] })

  const { data: topicsData, isLoading: topicsLoading, refetch: refetchTopics } = useTopics(workspaceId || '')
  const topics: SettingsTopic[] = topicsData?.data || []

  // Every prompt in the workspace (no metrics), narrowed to the chosen topic here.
  const promptListQ = usePromptList(workspaceId)
  const { data: promptsData, refetch: refetchPrompts, isLoading: promptsLoading, isFetching: promptsFetching } = promptListQ
  useViewTiming('ai-visibility-settings', promptListQ)
  const prompts = useMemo((): SettingsPrompt[] => {
    const all: SettingsPrompt[] = promptsData?.data || []
    return selectedTopicId && selectedTopicId !== 'all' ? all.filter((p) => p.topic_id === selectedTopicId) : all
  }, [promptsData, selectedTopicId])

  // New prompts default to the platforms the plan allows.
  useEffect(() => {
    const models = promptLimitsData?.allowed_models
    if (!models) return
    setPromptForm((prev) => (prev.target_models.length === 0 ? { ...prev, target_models: models } : prev))
  }, [promptLimitsData])

  // After a prompt write: the list, the topic prompt counts and the plan usage all change.
  const afterPromptWrite = async () => {
    await refetchPrompts()
    queryClient.invalidateQueries({ queryKey: ['ai-prompts'] })
    await refetchTopics()
    invalidateLimits()
  }

  const handleDeleteTopic = async (topicToDelete: string) => {
    try {
      const response = await fetch(`/api/ai-visibility/topics/${topicToDelete}`, { method: 'DELETE' })
      if (response.ok) {
        toast('Success', { description: 'Topic deleted successfully!' })
        await refetchTopics()
        if (selectedTopicId === topicToDelete) setSelectedTopicId('all')
      } else {
        toast.error('Error', { description: 'Failed to delete topic' })
      }
    } catch {
      toast.error('Error', { description: 'Failed to delete topic' })
    }
  }

  const handleSavePrompt = async () => {
    if (!workspaceId) {
      toast.error('Error', { description: 'No workspace selected' })
      return
    }

    if (!promptForm.topic_id || !promptForm.prompt_text) {
      toast.error('Error', { description: 'Please fill in all required fields' })
      return
    }

    if (!promptForm.target_models || promptForm.target_models.length === 0) {
      toast.error('Error', { description: 'Please select at least one AI model to track' })
      return
    }

    try {
      const url = editingPrompt
        ? `/api/ai-visibility/prompts/${editingPrompt.id}`
        : '/api/ai-visibility/prompts'

      const response = await fetch(url, {
        method: editingPrompt ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...promptForm,
          workspace_id: workspaceId,
          enabled: true
        })
      })

      if (response.ok) {
        toast('Success', { description: `Prompt ${editingPrompt ? 'updated' : 'created'} successfully!` })
        setShowPromptDialog(false)
        setEditingPrompt(null)
        setPromptForm({ topic_id: '', prompt_text: '', priority: 1, country: 'US', target_models: ['chatgpt'] })
        await afterPromptWrite()
      } else {
        const error = await response.json()
        toast.error('Error', { description: error.error || 'Failed to save prompt' })
      }
    } catch {
      toast.error('Error', { description: 'Failed to save prompt' })
    }
  }

  const handleDeletePrompt = async (promptToDelete: string) => {
    try {
      const response = await fetch(`/api/ai-visibility/prompts/${promptToDelete}`, { method: 'DELETE' })
      if (response.ok) {
        toast('Success', { description: 'Prompt deleted successfully!' })
        await afterPromptWrite()
      } else {
        toast.error('Error', { description: 'Failed to delete prompt' })
      }
    } catch {
      toast.error('Error', { description: 'Failed to delete prompt' })
    }
  }

  const handleTogglePromptStatus = async (promptToToggle: { id: string; currentStatus: boolean }) => {
    try {
      const response = await fetch(`/api/ai-visibility/prompts/${promptToToggle.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: !promptToToggle.currentStatus
        })
      })

      if (response.ok) {
        toast.success(`Prompt ${!promptToToggle.currentStatus ? 'activated' : 'deactivated'}`)
        await refetchPrompts(); queryClient.invalidateQueries({ queryKey: ['ai-prompts'] })
        // Enabled prompts count against the plan, shown here and on the sidebar.
        invalidateLimits()
        refreshSubscriptionData()
      } else {
        // Over the plan's limit the route answers 403 with a sentence meant for the person.
        const json = await response.json().catch(() => ({}))
        toast.error(`Could not ${promptToToggle.currentStatus ? 'deactivate' : 'activate'} the prompt`, {
          description: json.error || 'Try again in a moment.',
        })
      }
    } catch {
      toast.error('Error', { description: 'Failed to update prompt status' })
    }
  }

  const handleRunAll = async () => {
    if (!workspaceId) {
      toast.error('Error', { description: 'No workspace selected' })
      return
    }

    setRunningAll(true)
    try {
      const response = await fetch('/api/ai-visibility/prompts/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace_id: workspaceId })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message || result.error || 'Could not start the run')
      toast('On-demand run triggered', { description: 'New responses will start reflecting within the next 30 minutes.' })
    } catch (error) {
      toast.error('Error', { description: errorMessage(error, 'Could not start the run') })
    } finally {
      setRunningAll(false)
    }
  }

  const handleRunPrompt = async (promptId: string) => {
    if (!workspaceId) {
      toast.error('Error', { description: 'No workspace selected' })
      return
    }

    setExecutingPromptId(promptId)
    try {
      const response = await fetch('/api/ai-visibility/prompts/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt_id: promptId, workspace_id: workspaceId })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message || result.error || 'Could not start the run')
      toast('On-demand run triggered', { description: 'New response will start reflecting within the next 30 minutes.' })
    } catch (error) {
      toast.error('Error', { description: errorMessage(error, 'Could not start the run') })
    } finally {
      setExecutingPromptId(null)
    }
  }

  return (
    <>
      {active && (
        <PageBody className="gap-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="heading-section">Configure Topics & Prompts</h3>
              <p className="mt-0.5 text-xm text-muted-foreground">
                {promptSet === 'tracking'
                  ? 'Create topics to organize your prompts and track how AI responds to specific queries related to your brand.'
                  : 'A weekly set of questions about your brand and competitors that powers Perception. Free, and outside your prompt limit.'}
              </p>
            </div>
            <SegmentedControl<'tracking' | 'perception'>
              value={promptSet}
              onChange={setPromptSet}
              options={[{ value: 'tracking', label: 'Tracking prompts' }, { value: 'perception', label: 'Perception prompts' }]}
            />
          </div>

          {promptSet === 'perception' && (
            <>
              <PerceptionSettings workspaceId={workspaceId} />
              <PerceptionPromptsView />
            </>
          )}

          {promptSet === 'tracking' && (
          <Card className="overflow-hidden">
            <div className="flex min-h-150">
              <TopicSidebar
                topics={topics.map((t) => ({ id: t.id, name: t.name, promptCount: t.prompt_count || 0 }))}
                selectedTopic={selectedTopicId}
                onSelect={setSelectedTopicId}
                loading={topicsLoading}
                totalCount={prompts.length}
                width="w-72"
                className="bg-subtle"
                newTopicLabel="Add"
                onNewTopic={() => {
                  setEditingTopic(null)
                  setShowTopicDialog(true)
                }}
                onEditTopic={(t) => {
                  const topic = topics.find((x) => x.id === t.id)
                  if (!topic) return
                  setEditingTopic(topic)
                  setShowTopicDialog(true)
                }}
                onDeleteTopic={async (t) => {
                  if (await confirm({
                    title: 'Delete Topic?',
                    description: 'This will permanently delete this topic and all associated prompts. This action cannot be undone.',
                  })) handleDeleteTopic(t.id)
                }}
              />

              <div className="flex-1 min-w-0 flex flex-col">
                <div className="border-b border-border p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-foreground">
                          {selectedTopicId === 'all'
                            ? 'All Prompts'
                            : topics.find((t) => t.id === selectedTopicId)?.name || 'Select a topic'}
                        </span>
                        <InfoTip
                          title="Prompts"
                          note="Prompts phrased the way a buyer would ask tell you more than brand-name searches, because that is where an answer can still be won."
                        >
                          The questions you want tracked across the AI platforms. Each one is run on every selected platform on its own schedule.
                        </InfoTip>
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {prompts.length} {prompts.length === 1 ? 'prompt' : 'prompts'}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      {promptLimits && promptLimits.prompt_limit != null && promptLimits.remaining_prompts != null && (
                        <div className="flex items-center gap-1.5" title="Prompts in use across all your workspaces, out of your plan's limit">
                          {/* Ring only, no % label: the "40 / 50" beside it already says the number,
                              so the gauge just shows how close the limit is at a glance. */}
                          <CircularProgress
                            value={promptLimits.prompt_limit > 0
                              ? Math.min(100, Math.round((promptLimits.current_count / promptLimits.prompt_limit) * 100))
                              : 0}
                            size={18}
                            strokeWidth={2.5}
                            // showLabel defaults to true, so it has to be switched off explicitly.
                            showLabel={false}
                          />
                          <span className="text-xs tabular-nums">
                          <span className={cn(
                            'font-medium',
                            promptLimits.remaining_prompts <= 0 ? 'tone-red text-tone-fg'
                              : promptLimits.remaining_prompts <= 2 ? 'tone-amber text-tone-fg'
                              : 'text-foreground',
                          )}>
                            {promptLimits.current_count}
                          </span>
                          <span className="text-muted-foreground"> / {promptLimits.prompt_limit}</span>
                          </span>
                        </div>
                      )}

                      <AddPromptsMenu
                        topicId={selectedTopicId && selectedTopicId !== 'all' ? selectedTopicId : null}
                        onAdded={() => { refetchPrompts(); refetchTopics() }}
                        size="sm"
                      />

                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            onClick={handleRunAll}
                            loading={runningAll}
                            disabled={prompts.length === 0}
                            variant="secondary"
                            size="sm"
                          >
                            {!runningAll && <BoltIcon />}
                            {runningAll ? 'Executing...' : 'Test Execute All'}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          Instantly execute all enabled prompts using the existing Inngest functions. Use this to test BrightData integration without waiting for the scheduler.
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-4">
                  <PromptSettingsTable
                    rows={prompts.map((p) => ({
                      id: p.id,
                      prompt_text: p.prompt_text,
                      topic_id: p.topic_id,
                      topic_name: topics.find((t) => t.id === p.topic_id)?.name,
                      priority: p.priority,
                      country: p.country || null,
                      target_models: p.target_models || null,
                      enabled: p.enabled,
                      tag_ids: sampleMode ? [] : (p.tag_ids ?? []),
                      branding: p.branding ?? null,
                      branding_source: p.branding_source ?? null,
                      intent: p.intent ?? null,
                      intent_source: p.intent_source ?? null,
                    }))}
                    workspaceId={workspaceId}
                    loading={(promptsLoading || promptsFetching) && prompts.length === 0}
                    models={AVAILABLE_MODELS}
                    defaultModels={allowedModels}
                    executingPromptId={executingPromptId}
                    // The rail already says which topic you are in, unless you are across all of them.
                    showTopicColumn={selectedTopicId === 'all' || !selectedTopicId}
                    onExecute={handleRunPrompt}
                    onEdit={(row) => {
                      const prompt = prompts.find((p) => p.id === row.id)
                      if (!prompt) return
                      setEditingPrompt(prompt)
                      setPromptForm({
                        topic_id: prompt.topic_id,
                        prompt_text: prompt.prompt_text,
                        priority: prompt.priority,
                        country: prompt.country || 'US',
                        target_models: prompt.target_models && prompt.target_models.length > 0
                          ? prompt.target_models
                          : allowedModels,
                      })
                      setShowPromptDialog(true)
                    }}
                    onDelete={async (id) => {
                      if (await confirm({
                        title: 'Delete Prompt?',
                        description: 'This will permanently delete this prompt and all its execution history. This action cannot be undone.',
                      })) handleDeletePrompt(id)
                    }}
                    onToggle={async (row) => {
                      const on = row.enabled
                      if (await confirm({
                        title: `${on ? 'Deactivate' : 'Activate'} Prompt?`,
                        description: on
                          ? 'This prompt will stop tracking AI responses until reactivated. It will remain in your prompt count.'
                          : 'This prompt will start tracking AI responses across the selected AI models. Make sure you have available execution capacity in your plan.',
                        action: on ? 'Deactivate' : 'Activate',
                        destructive: false,
                      })) handleTogglePromptStatus({ id: row.id, currentStatus: on })
                    }}
                  />
                </div>
              </div>
            </div>
          </Card>
          )}
        </PageBody>
      )}

      <TopicDialog
        open={showTopicDialog}
        onOpenChange={(o) => { setShowTopicDialog(o); if (!o) setEditingTopic(null) }}
        workspaceId={workspaceId}
        topic={editingTopic ? { id: editingTopic.id, name: editingTopic.name } : null}
        onSaved={() => { setEditingTopic(null); refetchTopics() }}
      />

      <PromptDialog
        open={showPromptDialog}
        onOpenChange={setShowPromptDialog}
        editing={!!editingPrompt}
        sampleMode={sampleMode}
        topics={topics}
        form={promptForm}
        onFormChange={setPromptForm}
        allowedModels={allowedModels}
        workspaceSlug={workspaceSlug}
        onSave={handleSavePrompt}
      />
    </>
  )
}
