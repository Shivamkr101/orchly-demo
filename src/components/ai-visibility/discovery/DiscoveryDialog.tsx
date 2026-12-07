'use client'
/**
 * "Research with Orchly AI": Setup, Topics and Review over the streamed discovery engine (POST
 * /api/ai-visibility/discovery), then one save of the chosen rows through the batch endpoint. Setup
 * and Topics sit in a medium dialog; Review widens to the PromptComposer once prompts arrive.
 */
import { ArrowPathIcon } from '@heroicons/react/24/outline'
import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { useTopics } from '@/hooks/useAIVisibilityData'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { cn } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'
import type { DiscoveredTopic, DiscoveryResult, Market } from '@/lib/prompt-discovery/types'
import { DiscoveryAnalysis, TOPIC_STAGES, streamDiscovery, useDiscoveryProgress } from './DiscoveryAnalysis'
import { COMPOSER_DIALOG_CLASS, ComposerStatus, PromptComposer, useGuardedClose } from './PromptComposer'
import { DEFAULT_MIX, INTENT_KEYS, MAX_COUNT, MIN_COUNT, SetupStep, type Mix } from './DiscoverySetupStep'
import { MAX_TOPICS, TopicsStep, topicKey, type TopicPick } from './DiscoveryTopicsStep'
import { defaultMarketOf, draftsFromResult, plural, usePromptDrafts, usePromptLimits, useSaveDrafts } from './drafts'

type Step = 'setup' | 'topics' | 'review'
const STEPS: { id: Step; label: string }[] = [
  { id: 'setup', label: 'Setup' },
  { id: 'topics', label: 'Topics' },
  { id: 'review', label: 'Review' },
]

/** Medium for Setup, Topics and the analysis; the composer takes the full width. */
const MEDIUM = 'max-w-[45rem]'

export function DiscoveryDialog({ open, onOpenChange, onAdded }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdded?: () => void
}) {
  const currentWorkspace = useWorkspaceStore((s) => s.currentWorkspace)
  const workspaceId = currentWorkspace?.id ?? ''
  const confirm = useConfirm()
  const defaultMarket = defaultMarketOf(currentWorkspace)

  const { data: limits } = usePromptLimits(workspaceId, open)
  const { data: topicsData } = useTopics(open ? workspaceId : '')
  const existingTopics = ((topicsData?.data ?? []) as { id: string; name: string }[])

  const [step, setStep] = useState<Step>('setup')

  // Setup
  const [count, setCount] = useState(20)
  const [brandedPct, setBrandedPct] = useState(20)
  const [mix, setMix] = useState<Mix>(DEFAULT_MIX)
  const [markets, setMarkets] = useState<Market[]>([defaultMarket])
  const [context, setContext] = useState('')
  const mixTotal = INTENT_KEYS.reduce((a, k) => a + (mix[k] || 0), 0)

  // Topics
  const [suggested, setSuggested] = useState<DiscoveredTopic[] | null>(null)
  const [topicsSig, setTopicsSig] = useState<string | null>(null)
  const [topicsLoading, setTopicsLoading] = useState(false)
  const [topicsError, setTopicsError] = useState<string | null>(null)
  const topicProgress = useDiscoveryProgress()
  const [picked, setPicked] = useState<Map<string, TopicPick>>(new Map())
  const [customTopics, setCustomTopics] = useState<TopicPick[]>([])

  // Review
  const [result, setResult] = useState<DiscoveryResult | null>(null)
  const drafts = usePromptDrafts()
  const [running, setRunning] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  const runProgress = useDiscoveryProgress()
  const { save, saving, error: saveError, setError: setSaveError } = useSaveDrafts(workspaceId)
  // The request the shown result answers, so going Back and forth without changes keeps it.
  const [resultSig, setResultSig] = useState<string | null>(null)
  // One run in flight at a time; closing the dialog stops it.
  const abortRef = useRef<AbortController | null>(null)
  const nextRun = () => {
    abortRef.current?.abort()
    abortRef.current = new AbortController()
    return abortRef.current.signal
  }

  // A fresh start on every open.
  useEffect(() => {
    if (!open) { abortRef.current?.abort(); return }
    setStep('setup')
    setCount(20); setBrandedPct(20); setMix(DEFAULT_MIX)
    setMarkets([defaultMarket]); setContext('')
    setSuggested(null); setTopicsSig(null); setTopicsError(null); setPicked(new Map()); setCustomTopics([])
    setResult(null); setResultSig(null); drafts.reset({ topics: [], rows: [] }); setRunError(null); setSaveError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Topics depend on the markets and the context; a change to either suggests them again.
  const topicsRequest = {
    workspace_id: workspaceId,
    stage: 'topics',
    markets,
    context: context.trim() || undefined,
  }
  const nextTopicsSig = JSON.stringify(topicsRequest)

  const loadTopics = async () => {
    const signal = nextRun()
    setTopicsLoading(true)
    setTopicsError(null)
    topicProgress.clear()
    try {
      const r = await streamDiscovery(topicsRequest, topicProgress.push, signal)
      setSuggested(r.topics)
      setTopicsSig(nextTopicsSig)
      // Suggestions start ticked (with any topics the person added); their other topics wait to be chosen.
      setPicked((prev) => {
        const next = new Map<string, TopicPick>(r.topics.slice(0, MAX_TOPICS).map((t) => {
          const p: TopicPick = { id: t.id, name: t.name }
          return [topicKey(p), p]
        }))
        for (const t of customTopics) if (prev.has(topicKey(t)) && next.size < MAX_TOPICS) next.set(topicKey(t), t)
        return next
      })
    } catch (e) {
      if (errorMessage(e) !== 'aborted') setTopicsError(errorMessage(e))
    } finally {
      if (!signal.aborted) setTopicsLoading(false)
    }
  }

  const promptsRequest = {
    workspace_id: workspaceId,
    stage: 'prompts',
    count,
    branded_share: brandedPct / 100,
    intent_mix: mix,
    topics: [...picked.values()].map((t) => (t.id ? { id: t.id, name: t.name } : { name: t.name })),
    markets,
    context: context.trim() || undefined,
  }
  const requestSig = JSON.stringify(promptsRequest)

  const runPrompts = async () => {
    const signal = nextRun()
    setRunning(true)
    setRunError(null)
    setSaveError(null)
    runProgress.clear()
    try {
      const r = await streamDiscovery(promptsRequest, runProgress.push, signal)
      setResult(r)
      setResultSig(requestSig)
      drafts.reset(draftsFromResult(r, existingTopics))
    } catch (e) {
      if (errorMessage(e) !== 'aborted') setRunError(errorMessage(e))
    } finally {
      if (!signal.aborted) setRunning(false)
    }
  }

  const goTo = (next: Step) => {
    setStep(next)
    if (next === 'topics' && topicsSig !== nextTopicsSig && !topicsLoading) void loadTopics()
    if (next === 'review' && (!result || resultSig !== requestSig) && !running) void runPrompts()
  }

  const regenerate = async () => {
    if (drafts.touched && !(await confirm({
      title: 'Regenerate prompts?',
      description: 'Your edits to this list will be replaced.',
      action: 'Regenerate',
    }))) return
    void runPrompts()
  }

  const addTopic = (raw: string) => {
    const name = raw.trim().replace(/\s+/g, ' ').slice(0, 80)
    if (!name) return
    const match = existingTopics.find((t) => t.name.trim().toLowerCase() === name.toLowerCase())
      ?? suggested?.find((t) => t.name.trim().toLowerCase() === name.toLowerCase())
    const pick: TopicPick = match ? { id: match.id, name: match.name } : { name }
    if (!match && !customTopics.some((t) => topicKey(t) === topicKey(pick))) setCustomTopics((c) => [...c, pick])
    if (picked.size < MAX_TOPICS) setPicked((m) => new Map(m).set(topicKey(pick), pick))
  }

  const togglePick = (t: TopicPick, on: boolean) =>
    setPicked((m) => {
      const next = new Map(m)
      if (on) { if (next.size < MAX_TOPICS) next.set(topicKey(t), t) } else next.delete(topicKey(t))
      return next
    })

  const selectedCount = drafts.savable.length

  const onSave = async () => {
    const r = await save(drafts)
    if (!r) return
    onAdded?.()
    onOpenChange(false)
  }

  const stepIndex = STEPS.findIndex((s) => s.id === step)
  const canNext =
    step === 'setup'
      ? count >= MIN_COUNT && count <= MAX_COUNT && mixTotal === 100
        && markets.length > 0 && markets.every((m) => m.country && m.language)
      : step === 'topics' ? picked.size > 0 && !topicsLoading && !topicsError
      : false
  const reviewing = step === 'review' && !!result && !running && !runError
  const requestOpenChange = useGuardedClose(onOpenChange, { dirty: !!result, busy: saving, count: drafts.savable.length })

  return (
    <Dialog open={open} onOpenChange={(v) => void requestOpenChange(v)}>
      <DialogContent
        size="2xl"
        height={reviewing ? 'fill' : 'auto'}
        className={cn(
          'transition-[max-width] duration-300 ease-out motion-reduce:transition-none',
          reviewing ? COMPOSER_DIALOG_CLASS : MEDIUM,
        )}
        aria-describedby={undefined}
        // Escape inside an inline editor cancels that edit; it must not close the whole dialog.
        onEscapeKeyDown={(e) => { if ((e.target as HTMLElement | null)?.closest?.('[data-inline-edit]')) e.preventDefault() }}
      >
        <DialogHeader className="flex-row items-center justify-between gap-4 pr-11">
          <DialogTitle>Research prompts</DialogTitle>
          <StepProgress current={stepIndex} />
        </DialogHeader>

        <DialogBody className={cn(reviewing && 'flex flex-col overflow-hidden')}>
          {step === 'setup' && (
            <SetupStep
              count={count} setCount={setCount}
              brandedPct={brandedPct} setBrandedPct={setBrandedPct}
              brand={currentWorkspace?.name?.trim() || 'your brand'}
              setMix={setMix}
              mix={mix} mixTotal={mixTotal}
              markets={markets} setMarkets={setMarkets}
              context={context} setContext={setContext}
              limits={limits}
            />
          )}

          {step === 'topics' && (
            topicsError ? (
              <DiscoveryAnalysis
                title="Finding topics"
                stages={TOPIC_STAGES}
                events={topicProgress.events}
                error={topicsError}
                onRetry={() => void loadTopics()}
                className="mx-auto w-full max-w-lg items-center text-center [&_p]:mx-auto"
              />
            ) : (
              <TopicsStep
                loading={topicsLoading}
                progress={(
                  <DiscoveryAnalysis
                    compact
                    title="Finding topics"
                    stages={TOPIC_STAGES}
                    events={topicProgress.events}
                  />
                )}
                suggested={suggested ?? []}
                existing={existingTopics}
                custom={customTopics}
                picked={picked}
                onToggle={togglePick}
                onAdd={addTopic}
              />
            )
          )}

          {step === 'review' && (
            running || runError ? (
              <DiscoveryAnalysis
                title={`Finding ${plural(count, 'prompt')}`}
                note={`Across ${plural(picked.size, 'topic')} and ${plural(markets.length, 'market')}`}
                events={runProgress.events}
                error={runError}
                onRetry={() => void runPrompts()}
                className={cn('mx-auto w-full max-w-md', runError && 'items-center text-center [&_p]:mx-auto')}
              />
            ) : result ? (
              <PromptComposer
                drafts={drafts}
                workspaceId={workspaceId}
                markets={result.markets.length ? result.markets : markets}
                allowedModels={result.allowedModels}
              />
            ) : null
          )}
        </DialogBody>

        <DialogFooter className="justify-between gap-4">
          <div className="min-w-0">
            {reviewing && <ComposerStatus drafts={drafts} limits={limits} error={saveError} />}
            {step === 'topics' && !topicsLoading && !topicsError && (
              <span className="text-sm text-foreground-secondary">
                {picked.size
                  ? `${plural(picked.size, 'topic')} selected, prompts spread evenly`
                  : 'Pick at least one topic'}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            {stepIndex > 0 && (
              <Button variant="ghost" onClick={() => goTo(STEPS[stepIndex - 1].id)} disabled={saving}>
                Back
              </Button>
            )}
            {step === 'setup' && (
              <Button onClick={() => goTo('topics')} disabled={!canNext}>Next</Button>
            )}
            {step === 'topics' && (
              <Button onClick={() => goTo('review')} disabled={!canNext}>Research prompts</Button>
            )}
            {step === 'review' && (
              <>
                {result && !running && (
                  <Button variant="secondary" onClick={() => void regenerate()} disabled={saving}>
                    <ArrowPathIcon />
                    Regenerate
                  </Button>
                )}
                <Button onClick={() => void onSave()} loading={saving} disabled={!reviewing || !selectedCount}>
                  {reviewing ? `Add ${plural(selectedCount, 'prompt')}` : 'Add prompts'}
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function StepProgress({ current }: { current: number }) {
  return (
    <div className="flex shrink-0 items-center gap-2.5">
      <p className="text-xs text-muted-foreground">
        <span className="text-foreground-secondary">{STEPS[current].label}</span>
        <span className="tabular-nums"> · {current + 1} of {STEPS.length}</span>
      </p>
      <div className="flex gap-1" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={current + 1} aria-label={`Step ${current + 1} of ${STEPS.length}`}>
        {STEPS.map((s, i) => (
          <span
            key={s.id}
            className={cn('h-1 w-6 rounded-full transition-colors duration-300', i <= current ? 'bg-foreground' : 'bg-track')}
          />
        ))}
      </div>
    </div>
  )
}
