'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import type { DateRange } from 'react-day-picker'
import { ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline'
import { PageBody } from '@/components/ui/page'
import { SegmentedControl } from '@/components/ui/segmented'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { EmptyState } from '@/components/ui/empty-state'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { RunGlyph } from '@/components/ui/run-glyph'
import { toast } from '@/components/ui/toast'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { PlatformMultiSelect } from '../AIVisibilityFilters'
import { type PerceptionFilters, postJson, useInvalidatePerception, usePerceptionOverview } from './use-perception'
import { resolveRange, useSentiment } from '@/hooks/useAIVisibilityData'
import { useBrandFilter } from '../BrandFilterContext'
import { useViewTiming } from '../use-view-timing'
import { BrandMark } from './parts'
import { ReputationView } from './ReputationView'
import { ObjectionsView } from './ObjectionsView'
import { FactCheckView } from './FactCheckView'
import { EvidenceDrawer, type EvidenceTarget } from './EvidenceDrawer'
import { ManageGroupsDialog } from './ManageGroupsDialog'

/*
 * Perception: how AI engines see the brand, in three views.
 *   Reputation   the sentiment score (daily tracked prompts) with the qualities AI ascribes to the
 *                brand and who it names first for them (weekly perception prompts)
 *   Objections   why AI tells buyers not to pick the brand
 *   Fact check   what AI gets wrong, against Brand Brain facts
 */

type View = 'reputation' | 'objections' | 'facts'
const VIEWS: { value: View; label: string }[] = [
  { value: 'reputation', label: 'Reputation' },
  { value: 'objections', label: 'Objections' },
  { value: 'facts', label: 'Fact check' },
]
/** Links from before the merge (?view=sentiment, ?view=attributes) land on Reputation. */
const LEGACY: Record<string, View> = { sentiment: 'reputation', attributes: 'reputation' }

interface Props {
  selectedPlatform: string
  setSelectedPlatform: (p: string) => void
  /** The section's date filter, shared with every other tab. */
  selectedDateRange: string
  customDateRange?: DateRange
  handleDateRangeChange: (value: string, customRange?: DateRange) => void
}

export function PerceptionTab({ selectedPlatform, setSelectedPlatform, selectedDateRange, customDateRange, handleDateRangeChange }: Props) {
  const pathname = usePathname()
  const search = useSearchParams()
  const ws = useWorkspaceStore((s) => s.currentWorkspace)
  const asked = search?.get('view') ?? ''
  const view: View = VIEWS.some((v) => v.value === asked) ? (asked as View) : LEGACY[asked] ?? 'reputation'
  const setView = (v: View) => {
    const sp = new URLSearchParams(search?.toString())
    sp.set('view', v)
    // A view is state in the URL, not a new page: no server round trip (Next syncs useSearchParams).
    window.history.replaceState(null, '', `${pathname}?${sp.toString()}`)
  }

  const [brandId, setBrandId] = useState<string | null>(null)
  const [drawer, setDrawer] = useState<EvidenceTarget | null>(null)
  const [manage, setManage] = useState<'attribute' | 'objection' | null>(null)
  const invalidate = useInvalidatePerception()

  // The same calendar window as the sentiment score and every other tab (this month is the month).
  const range = useMemo(() => resolveRange(selectedDateRange, customDateRange), [selectedDateRange, customDateRange])
  const filters: PerceptionFilters = { workspaceId: ws?.id, range, platform: selectedPlatform, brandId }
  const overview = usePerceptionOverview(filters)
  const data = overview.data
  const brand = data?.brand
  useViewTiming('ai-visibility-perception', overview)

  /*
   * The sentiment score starts alongside the overview rather than after it. Its brand is the
   * overview's brand once that is known; before then, with no brand picked, it is the own brand,
   * which the section already has.
   */
  const section = useBrandFilter()
  const own = section?.brands.find((b) => b.isPrimary)
  const sentimentBrand = brand
    ? JSON.stringify({ name: brand.name, domain: brand.domain })
    : !brandId && own ? JSON.stringify({ name: own.brand_name, domain: own.brand_domain ?? null }) : ''
  const sentiment = useSentiment({
    workspaceId: ws?.id ?? '', topicId: 'all', dateRange: selectedDateRange, customDateRange, platform: selectedPlatform, brand: sentimentBrand,
  })

  const status = data?.status
  const [starting, setStarting] = useState(false)
  async function start() {
    if (!ws) return
    setStarting(true)
    try {
      const r = await postJson<{ started: string }>('/api/ai-visibility/perception/run', { workspace_id: ws.id })
      toast.success(r.started === 'setup' ? 'Setting up your perception prompts' : 'Run started', { description: 'Answers arrive over the next hour.' })
      setTimeout(invalidate, 4000)
    } catch (e) {
      toast.error('Could not start', { description: (e as Error).message })
    } finally {
      setStarting(false)
    }
  }

  const promptsHref = ws?.slug ? `/${ws.slug}/ai-visibility/settings?section=topics&prompts=perception` : '#'

  return (
    <div>
      <div className="sticky top-0 z-20 bg-background px-gutter pt-page-top pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <SegmentedControl<View> value={view} onChange={(v) => { setView(v); setDrawer(null) }} options={VIEWS} />
            {view !== 'facts' && data?.brands?.length ? (
              <Select value={brand?.id ?? ''} onValueChange={(v) => setBrandId(v)}>
                <SelectTrigger className="w-52"><SelectValue placeholder="Brand" /></SelectTrigger>
                <SelectContent>
                  {data.brands.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      <span className="flex items-center gap-2"><BrandMark brand={b} />{b.name}{b.isOwn ? ' (you)' : ''}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <PlatformMultiSelect value={selectedPlatform} onChange={setSelectedPlatform} />
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <DateRangePicker value={selectedDateRange} onChange={handleDateRangeChange} customDateRange={customDateRange} />
          </div>
        </div>
      </div>

      <PageBody className="pt-0">
        {overview.isLoading && !data ? (
          <div className="flex flex-col gap-section"><Skeleton className="h-24" /><div className="grid grid-cols-1 gap-6 xl:grid-cols-5"><Skeleton className="h-96 xl:col-span-2" /><Skeleton className="h-96 xl:col-span-3" /></div></div>
        ) : !status?.prompts && view !== 'reputation' ? (
          <EmptyState
            variant="feature"
            icon={ChatBubbleLeftRightIcon}
            title="See how AI sees your brand"
            description="Once a week we ask each AI engine a small set of questions about your brand and competitors: what they are good at, why someone would not pick them, and checkable facts. These do not count toward your prompt limit."
            action={<Button variant="ai" onClick={start} loading={starting}><RunGlyph />Set up perception</Button>}
          />
        ) : !status?.lastAnswerAt && view !== 'reputation' ? (
          <EmptyState
            variant="waiting"
            icon={ChatBubbleLeftRightIcon}
            title="Asking AI about your brand"
            description={`${status?.prompts ?? 0} perception prompts are running on each platform. The first answers land within the hour.`}
            action={<Button variant="secondary" asChild><Link href={promptsHref}>See the prompts</Link></Button>}
          />
        ) : view === 'facts' ? (
          <FactCheckView filters={filters} onOpen={setDrawer} />
        ) : !brand ? (
          <EmptyState variant="section" title="Set your brand first" description="Perception needs your own brand in AI Visibility settings." />
        ) : view === 'reputation' ? (
          <ReputationView
            data={data!}
            sentiment={sentiment}
            onOpen={setDrawer}
            onManage={() => setManage('attribute')}
          />
        ) : (
          <ObjectionsView data={data!} onOpen={setDrawer} onManage={() => setManage('objection')} />
        )}
      </PageBody>

      <EvidenceDrawer
        target={drawer}
        filters={view === 'facts' ? { ...filters, brandId: null } : { ...filters, brandId: brand?.id ?? null }}
        brandName={brand?.name ?? data?.brands?.find((b) => b.isOwn)?.name ?? 'your brand'}
        onClose={() => setDrawer(null)}
      />
      {ws?.id && manage && (
        <ManageGroupsDialog open={!!manage} onOpenChange={(o) => { if (!o) setManage(null) }} workspaceId={ws.id} kind={manage} />
      )}
    </div>
  )
}
