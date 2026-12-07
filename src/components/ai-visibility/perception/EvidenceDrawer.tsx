'use client'

import React from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { ArrowTopRightOnSquareIcon, CheckIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Sheet, SheetBody, SheetContent, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/empty-state'
import { AgentNote } from '@/components/ui/agent-note'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { RunGlyph } from '@/components/ui/run-glyph'
import { toast } from '@/components/ui/toast'
import { platformLogo, platformName } from '@/lib/platforms'
import { getFaviconUrl } from '@/lib/favicon'
import { SENTIMENT_COLORS } from '@/lib/theme/palette'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { capability, type AgentTaskDraft } from '@/lib/edition/capabilities'
import {
  type EvidenceSource, type PerceptionFilters, postJson, useInvalidatePerception, usePerceptionEvidence,
} from './use-perception'
import { PromptTypeBadge, SourceTypeBadge, TrackedBadge, VerdictBadge, ago } from './parts'
import { ResponseDetailDrawer } from '../ResponseDetailDrawer'
import { ChevronRightIcon } from '@heroicons/react/20/solid'
import { bareHost } from '@/lib/url'

/*
 * The one drawer behind every Perception row: what AI actually said (quotes, by platform and
 * prompt, each opening the full answer), the fact it was checked against, the cited sources, and
 * the agent's recommendation.
 */

/** What the view already knows about the row, so the agent note can be specific. */
interface EvidenceContext {
  /** % of answers about the brand that raise it. */
  share?: number | null
  /** % of its mentions that are negative / positive. */
  negativeShare?: number | null
  positiveShare?: number | null
  /** Objection score, 0-100. */
  score?: number | null
  /** Tracked quality: the brand's rank and score in best-for answers, and who leads if not the brand. */
  rank?: number | null
  ownScore?: number | null
  leader?: { name: string; score: number } | null
  platforms?: string[]
  answers?: number
}

export type EvidenceTarget =
  | { kind: 'attribute' | 'objection'; groupId: string; label: string; origin?: 'found' | 'target'; truth?: 'true' | 'false' | null; context?: EvidenceContext }
  | { kind: 'claim'; claimKey: string; label: string; verdict: string; factId: string | null; factText?: string | null; context?: EvidenceContext }

const TONE_EDGE: Record<number, string> = { 1: SENTIMENT_COLORS.positive, 0: 'var(--border-strong)', [-1]: SENTIMENT_COLORS.negative }

export function EvidenceDrawer({
  target, filters, brandName, onClose,
}: {
  target: EvidenceTarget | null
  filters: PerceptionFilters
  brandName: string
  onClose: () => void
}) {
  const ws = useWorkspaceStore((s) => s.currentWorkspace)
  const { data, isLoading } = usePerceptionEvidence(filters, target
    ? target.kind === 'claim' ? { kind: 'claim', claimKey: target.claimKey, label: target.label } : { kind: target.kind, groupId: target.groupId, label: target.label }
    : null)
  const invalidate = useInvalidatePerception()
  const [busy, setBusy] = React.useState<string | null>(null)
  // Agent boards are a paid feature; without them the drawer still shows the evidence.
  const createAgentTask = capability('createAgentTask')
  const [answer, setAnswer] = React.useState<{ id: string; quote: string; promptText: string; platform: string; at: string; text?: string } | null>(null)

  const owned = data?.sources.find((s) => s.sourceType === 'owned')
  const thirdParty = data?.sources.find((s) => s.sourceType !== 'owned')

  async function createTask(kind: 'refresh' | 'outreach' | 'write') {
    if (!ws || !target || !createAgentTask) return
    setBusy(kind)
    const quotes = (data?.statements ?? []).slice(0, 5).map((s) => `${platformName(s.platform)}: "${s.quote}"`)
    const evidence = { quotes, sources: (data?.sources ?? []).slice(0, 8).map((s) => s.url) }
    // The brief carries the same reasoning the drawer shows, so the agent starts from the why.
    const plan = recommendation(target, brandName, data?.statements.length ?? 0, data?.sources ?? [])
    const brief = `${plan.why}\n\nWhat to do:\n${plan.steps.map((st, i) => `${i + 1}. ${st}`).join('\n')}`
    let task: AgentTaskDraft
    if (target.kind === 'claim') {
      const fact = target.factText ? ` Our fact: ${target.factText}` : ''
      task = kind === 'refresh' && owned
        ? { board: 'content', agentSlug: 'article-refresher', title: `Correct "${target.label}" on ${new URL(owned.url).pathname}`,
            summary: `AI engines say: "${target.label}". That is wrong.${fact} This page is cited in those answers, so fixing it fixes what AI reads.\n\n${brief}`,
            inputs: { url: owned.url, wrong_claim: target.label, correct_fact: target.factText ?? null }, evidence, steps: plan.steps }
        : { board: 'offsite', agentSlug: 'outreach-builder', title: `Ask ${thirdParty?.domain ?? 'the source'} to correct a claim about ${brandName}`,
            summary: `AI engines repeat "${target.label}", citing ${thirdParty?.domain ?? 'third-party pages'}.${fact}\n\n${brief}`,
            inputs: { url: thirdParty?.url ?? null, wrong_claim: target.label, correct_fact: target.factText ?? null }, evidence, steps: plan.steps }
    } else {
      const isObjection = target.kind === 'objection'
      task = {
        board: 'content', agentSlug: 'article-writer',
        title: isObjection ? `Answer the objection "${target.label}"` : `Make AI associate ${brandName} with "${target.label}"`,
        summary: `${plan.headline}\n\n${brief}`,
        inputs: { topic: target.label, brand: brandName }, evidence, steps: plan.steps,
      }
    }
    try {
      await createAgentTask(ws.id, task)
      toast.success('Task created', { description: 'It is on the board, ready for the agent.' })
    } catch (e) {
      toast.error('Could not create the task', { description: (e as Error).message })
    } finally {
      setBusy(null)
    }
  }

  async function override(verdict: 'dismissed' | 'contradicted') {
    if (!ws || target?.kind !== 'claim') return
    setBusy(verdict)
    try {
      await postJson('/api/ai-visibility/perception/claims/override', {
        workspace_id: ws.id, claim_key: target.claimKey, verdict, fact_id: target.factId,
      })
      toast.success(verdict === 'dismissed' ? 'Marked correct' : 'Marked wrong', { description: 'Applies to this wording now and in future answers.' })
      invalidate()
      onClose()
    } catch (e) {
      toast.error('Could not save', { description: (e as Error).message })
    } finally {
      setBusy(null)
    }
  }

  const title = target?.label ?? ''
  return (
    <Sheet open={!!target} onOpenChange={(o) => { if (!o) onClose() }}>
      <SheetContent size="lg">
        <SheetHeader>
          <div className="flex flex-wrap items-center gap-2">
            {target?.kind === 'claim' && <VerdictBadge verdict={target.verdict} />}
            {target?.kind === 'objection' && <Badge tone="red">Objection</Badge>}
            {target?.kind === 'attribute' && (target.origin === 'target' ? <TrackedBadge size="md" label="Tracked quality" /> : <Badge>Quality</Badge>)}
            {target && 'truth' in target && target.truth === 'false' && <Badge tone="red">Contradicted by your facts</Badge>}
            {target && 'truth' in target && target.truth === 'true' && <Badge tone="gray">Supported by your facts</Badge>}
          </div>
          <SheetTitle className="text-balance">{title}</SheetTitle>
        </SheetHeader>

        <SheetBody className="flex flex-col gap-6">
          {target?.kind === 'claim' && (
            <section className="rounded-xl border border-border p-4">
              <p className="mb-1 text-xs text-muted-foreground">Your fact</p>
              {target.factText
                ? <p className="text-sm text-foreground">{target.factText}</p>
                : <p className="text-sm text-muted-foreground">No fact in Brand Brain covers this claim.</p>}
              {ws?.slug && (
                <Link href={`/${ws.slug}/brand-brain/company`} className="mt-2 inline-flex items-center gap-1 text-xs text-interactive hover:underline">
                  Edit facts in Brand Brain <ArrowTopRightOnSquareIcon className="size-3" />
                </Link>
              )}
            </section>
          )}

          {isLoading ? (
            <div className="flex flex-col gap-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20" />)}</div>
          ) : !data || !data.statements.length ? (
            <EmptyState variant="section" height="fit" title="No quotes in this period" description="Widen the date range to see older answers." />
          ) : (
            <>
              {target?.kind !== 'claim' && data.terms.length > 1 && (
                <section>
                  <h4 className="mb-2 text-sm font-medium text-foreground">How AI phrases it</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {data.terms.slice(0, 16).map((t) => (
                      <Badge key={t.id} size="lg">{t.text}<span className="text-muted-foreground">{t.occurrences}</span></Badge>
                    ))}
                  </div>
                </section>
              )}

              <section>
                <h4 className="mb-1 text-sm font-medium text-foreground">What AI said</h4>
                <p className="mb-2 text-xs text-muted-foreground">Open a quote to read the whole answer with the passage highlighted.</p>
                <ul className="flex flex-col gap-3">
                  {data.statements.slice(0, 20).map((s) => (
                    <li key={s.id}>
                     <button
                      type="button"
                      onClick={() => setAnswer({ id: s.answerId, quote: s.quote, promptText: s.promptText, platform: s.platform, at: s.at, text: s.answerText })}
                      className="group block w-full cursor-pointer rounded-xl border border-border p-3 text-left transition-colors hover:border-border-emphasis hover:bg-hover"
                     >
                      <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                        <Image src={platformLogo(s.platform)} alt="" width={14} height={14} className="rounded-sm" />
                        <span>{platformName(s.platform)}</span>
                        <span>·</span>
                        <span>{ago(s.at)}</span>
                        <span className="ml-auto"><PromptTypeBadge type={s.promptType} /></span>
                      </div>
                      <blockquote className="border-l-2 pl-3 text-sm text-foreground" style={{ borderColor: TONE_EDGE[s.tone] ?? TONE_EDGE[0] }}>
                        {s.quote}
                      </blockquote>
                      <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
                        <span className="min-w-0 flex-1 truncate" title={s.promptText}>Asked: {s.promptText}</span>
                        <span className="flex shrink-0 items-center text-foreground-secondary group-hover:text-foreground">Full answer<ChevronRightIcon className="size-4" /></span>
                      </p>
                     </button>
                    </li>
                  ))}
                </ul>
              </section>

              <section>
                <h4 className="mb-1 text-sm font-medium text-foreground">Cited sources</h4>
                <p className="mb-2 text-xs text-muted-foreground">Pages the AI engines cited in these answers, most cited first. Correcting a source changes what AI reads.</p>
                <DataTable
                  columns={SOURCE_COLUMNS}
                  rows={data.sources}
                  getRowId={(r) => r.url}
                  pagination="client"
                  pageSize={8}
                  empty={{ title: 'No cited sources', description: 'These answers cited no pages.' }}
                />
              </section>

              {target && (
                <AgentNote label="recommends">
                  {(() => {
                    const plan = recommendation(target, brandName, data.statements.length, data.sources)
                    return (
                      <div className="flex flex-col gap-3 text-sm">
                        <p className="font-medium text-foreground">{plan.headline}</p>
                        <div>
                          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Why it matters</p>
                          <p className="text-foreground-secondary">{plan.why}</p>
                        </div>
                        <div>
                          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">What to do</p>
                          <ol className="list-decimal space-y-1 pl-4 text-foreground-secondary">
                            {plan.steps.map((st, i) => <li key={i}>{st}</li>)}
                          </ol>
                        </div>
                      </div>
                    )
                  })()}
                </AgentNote>
              )}
            </>
          )}
        </SheetBody>

        {target && (target.kind === 'claim' || (createAgentTask && !isStrength(target))) && (
          <SheetFooter>
            {target.kind === 'claim' ? (
              <div className="flex w-full flex-wrap items-center gap-2">
                {createAgentTask && target.verdict === 'contradicted' && owned && (
                  <Button variant="ai" onClick={() => createTask('refresh')} loading={busy === 'refresh'}><RunGlyph />Fix my page</Button>
                )}
                {createAgentTask && target.verdict === 'contradicted' && thirdParty && (
                  <Button variant={owned ? 'secondary' : 'ai'} onClick={() => createTask('outreach')} loading={busy === 'outreach'}>
                    {!owned && <RunGlyph />}Ask {thirdParty.domain} to correct it
                  </Button>
                )}
                <span className="ml-auto flex gap-2">
                  {target.verdict !== 'dismissed' && (
                    <Button variant="secondary" onClick={() => override('dismissed')} loading={busy === 'dismissed'}><CheckIcon />It is correct</Button>
                  )}
                  {target.verdict !== 'contradicted' && (
                    <Button variant="destructive-ghost" onClick={() => override('contradicted')} loading={busy === 'contradicted'}><XMarkIcon />It is wrong</Button>
                  )}
                </span>
              </div>
            ) : (
              <Button variant="ai" onClick={() => createTask('write')} loading={busy === 'write'}><RunGlyph />Create content task</Button>
            )}
          </SheetFooter>
        )}
      </SheetContent>
      <ResponseDetailDrawer
        open={!!answer}
        onClose={() => setAnswer(null)}
        source="perception"
        workspaceId={ws?.id}
        highlight={answer?.quote}
        primaryBrandName={brandName}
        response={answer ? {
          id: answer.id, prompt_text: answer.promptText, model: answer.platform, executed_at: answer.at,
          // A sample answer carries its own text; there is nothing stored to fetch.
          ...(answer.text ? {
            response_text: answer.text, inline: true, brand_mentioned: true,
            citations: (data?.sources ?? []).slice(0, 5).map((c) => ({ url: c.url, domain: c.domain, title: c.title })),
          } : {}),
        } : null}
      />
    </Sheet>
  )
}

const SOURCE_COLUMNS: ColumnDef<EvidenceSource, unknown>[] = [
  {
    id: 'source', accessorKey: 'title', header: 'Source', size: 360, meta: { label: 'Source' },
    cell: ({ row }) => (
      <div className="flex min-w-0 items-center gap-2.5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={getFaviconUrl(row.original.domain)} alt="" width={16} height={16} className="shrink-0 rounded-sm" />
        <div className="min-w-0">
          <a href={row.original.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="block truncate text-sm text-foreground hover:text-interactive hover:underline">
            {row.original.title || row.original.url}
          </a>
          <p className="truncate text-xs text-muted-foreground">{row.original.domain}</p>
        </div>
      </div>
    ),
  },
  { id: 'type', accessorKey: 'sourceType', header: 'Type', size: 120, meta: { label: 'Type' }, cell: ({ row }) => <SourceTypeBadge type={row.original.sourceType} /> },
  {
    id: 'answers', accessorKey: 'answers', header: 'Cited in', size: 100,
    meta: { align: 'right', label: 'Cited in', info: 'How many of these answers cite the page.' },
    cell: ({ row }) => <span className="tabular-nums">{row.original.answers}</span>,
  },
]

const host = (u: string) => bareHost(u) ?? u
const pathOf = (u: string) => { try { return new URL(u).pathname } catch { return u } }
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/** A quality AI already judges well: mostly positive, nothing negative, and no rival ahead of the brand on it. */
function isStrength(target: EvidenceTarget | null): boolean {
  if (!target || target.kind !== 'attribute') return false
  const c = target.context ?? {}
  return (c.positiveShare ?? 0) >= 80 && (c.negativeShare ?? 0) === 0 && !c.leader
}

/**
 * The agent's read of one row: a headline, why it matters, and concrete steps, built from what the
 * drawer already knows (the numbers the view passed in, the quotes, and the cited sources by type).
 */
function recommendation(target: EvidenceTarget, brand: string, quotes: number, sources: EvidenceSource[]): { headline: string; why: string; steps: string[] } {
  const c = target.context ?? {}
  const owned = sources.filter((s) => s.sourceType === 'owned')
  const rivals = sources.filter((s) => s.sourceType === 'competitor')
  const third = sources.filter((s) => s.sourceType === 'earned')
  const topThird = third.slice(0, 3).map((s) => host(s.url))
  const platforms = (c.platforms ?? []).map((p) => platformName(p))
  const where = platforms.length ? ` on ${list(platforms)}` : ''

  if (target.kind === 'claim') {
    const fact = target.factText ? `Your Brand Brain says: "${target.factText}"` : 'No fact in Brand Brain covers this yet.'
    if (target.verdict !== 'contradicted') {
      return {
        headline: target.verdict === 'supported' ? 'AI has this right. Nothing to correct.' : 'No fact covers this claim, so it cannot be checked.',
        why: target.verdict === 'supported'
          ? `This claim matches your facts. Claims like it are what keep accuracy high.`
          : `Without a fact, a wrong version of this claim would go unnoticed.`,
        steps: target.verdict === 'supported'
          ? ['Keep the pages that state it current, especially when pricing or features change.']
          : ['If the claim matters to buyers, add the correct statement to Brand Brain as a fact.', 'Future answers are then checked against it automatically.'],
      }
    }
    const steps: string[] = []
    if (owned.length) steps.push(`Correct your own page first: ${host(owned[0].url)}${pathOf(owned[0].url)} is cited in these answers and is the fastest source to change. State the right fact plainly, near the top.`)
    if (third.length) steps.push(`Ask ${list(topThird)} to update ${third.length > 1 ? 'their pages' : 'the page'}, with your fact and a link that proves it.`)
    if (rivals.length) steps.push(`A competitor page (${host(rivals[0].url)}) is one of the sources. Publish a comparison page of your own so AI has a first-party answer to cite.`)
    if (!sources.length) steps.push('No page is cited, so this comes from what the model learned. Publish the correct fact on a page AI is likely to find: your pricing, features or FAQ page.')
    steps.push('It is rechecked in next week\'s run; the claim drops out of Contradicted once AI stops repeating it.')
    return {
      headline: `AI tells buyers something wrong about ${brand}${where}.`,
      why: `${fact} A buyer who reads the wrong version may rule ${brand} out before ever visiting your site.`,
      steps,
    }
  }

  if (target.kind === 'objection') {
    const share = c.share != null ? `${c.share}% of answers about ${brand}` : 'answers about the brand'
    if (target.truth === 'false') {
      return {
        headline: `"${target.label}" is misinformation: your own facts say otherwise.`,
        why: `AI raises it in ${share}${where}, and it is not true. Every time it appears, a buyer gets a reason to skip ${brand} that does not exist.`,
        steps: [
          ...(owned.length ? [`Fix ${host(owned[0].url)}${pathOf(owned[0].url)}: it is cited alongside the objection. Make the correct position explicit.`] : []),
          ...(third.length ? [`Ask ${list(topThird)} to correct their pages.`] : []),
          'Publish a short, factual page that answers this objection directly, so AI can quote the right version.',
          'See the matching claims in Fact check; they turn to supported once AI updates.',
        ],
      }
    }
    if (target.truth === 'true') {
      return {
        headline: `"${target.label}" is a real limitation, and AI says so.`,
        why: `Your facts support it, so content will not make it go away. It comes up in ${share}${where}.`,
        steps: [
          'Share it with the product team as buyer feedback, with the quotes above.',
          `Where it is a fit problem rather than a flaw, publish who ${brand} is for and who it is not for, so AI frames it that way.`,
          'If a workaround or roadmap item exists, document it publicly so AI can cite it.',
        ],
      }
    }
    return {
      headline: `AI gives "${target.label}" as a reason not to choose ${brand}.`,
      why: `It comes up in ${share}${where}${c.score != null ? `, with an objection score of ${Math.round(c.score)} of 100 (how often and how early it is raised)` : ''}. Nothing on record answers it, so AI fills the gap with ${third.length ? 'third-party opinions' : 'guesses'}.`,
      steps: [
        `Publish a page that names the concern and answers it with specifics AI can quote: numbers, examples, how ${brand} handles it.`,
        ...(topThird.length ? [`The answers lean on ${list(topThird)}. Pitch a correction or a fresh perspective there.`] : []),
        'If it is in fact true, add it to Brand Brain as a fact, so it is tracked as a real limitation instead.',
      ],
    }
  }

  // attribute
  if (isStrength(target)) {
    return {
      headline: `AI already sees ${target.label.toLowerCase()} as a strength of ${brand}.`,
      why: `${c.positiveShare != null ? `${c.positiveShare}% of what AI says about it is positive` : 'What AI says about it is positive'}${c.rank === 1 ? `, and it names ${brand} first when buyers ask about it` : ''}. Nothing here needs fixing.`,
      steps: ['No action needed. Keep the pages that make this case current, so the next weekly run finds the same story.'],
    }
  }
  if (target.origin === 'target' && c.leader) {
    return {
      headline: `${c.leader.name} owns "${target.label}" in AI answers, not ${brand}.`,
      why: `When buyers ask which product is best for ${target.label.toLowerCase()}, AI names ${c.leader.name} first (score ${Math.round(c.leader.score)}) and ${brand} ${c.rank ? `at #${c.rank}` : 'rarely'} (score ${Math.round(c.ownScore ?? 0)}). That is where the shortlist gets made.`,
      steps: [
        `Publish a page that proves ${target.label.toLowerCase()} with specifics: numbers, comparisons, customer examples.`,
        ...(topThird.length ? [`Get covered on the sources AI cites for this question: ${list(topThird)}.`] : []),
        `Make sure your own product pages say it in the same words buyers use: "${target.label.toLowerCase()}".`,
      ],
    }
  }
  if (c.negativeShare != null && c.negativeShare >= 30) {
    return {
      headline: `AI brings up ${target.label.toLowerCase()} for ${brand}, mostly critically.`,
      why: `${c.negativeShare}% of what AI says about it is negative${where}. It is part of how buyers first hear about ${brand}.`,
      steps: [
        'Read the negative quotes above: check whether they are current or describe an old version.',
        ...(owned.length ? [`Update ${host(owned[0].url)}${pathOf(owned[0].url)} with how it works today.`] : ['Publish a page that shows how it works today.']),
        ...(topThird.length ? [`Ask ${list(topThird)} to refresh their coverage.`] : []),
      ],
    }
  }
  return {
    headline: `"${target.label}" is part of how AI describes ${brand}${c.share != null ? `: it comes up in ${c.share}% of answers` : ''}.`,
    why: target.origin === 'target'
      ? `It is a quality you track, and AI already names ${brand} ${c.rank ? `#${c.rank}` : 'for it'}. Holding that position takes fresh proof as competitors publish.`
      : `This is the language AI uses for ${brand}. Where it is a strength, repeating it on your pages makes it stick; where it is not how you want to be seen, it needs counter-evidence.`,
    steps: [
      `Use the same words on your homepage and product pages so AI keeps connecting "${target.label.toLowerCase()}" with ${brand}.`,
      ...(topThird.length ? [`The sources shaping this are ${list(topThird)}; keep them current.`] : []),
      ...(target.origin !== 'target' ? ['Track it as a quality in Manage to see who AI names first for it.'] : []),
    ],
  }
}
