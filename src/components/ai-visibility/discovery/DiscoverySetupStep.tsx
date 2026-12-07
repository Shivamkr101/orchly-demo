'use client'
/** Research dialog, step 1: how many prompts, their branded and intent split, markets and context. */
import { MinusIcon, PlusIcon, XMarkIcon } from '@heroicons/react/24/outline'
import React, { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Combobox, type ComboboxOption } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SegmentedControl } from '@/components/ui/segmented'
import { InfoTip } from '@/components/ui/info-tip'
import { Textarea } from '@/components/ui/textarea'
import { UNIQUE_COUNTRIES } from '@/lib/constants/countries'
import { LANGUAGE_OPTIONS } from '@/lib/constants/languages'
import { cn } from '@/lib/utils'
import type { Market } from '@/lib/prompt-discovery/types'
import { PlanRoom } from './ComposerStatus'
import { roomLeft, type PromptLimits } from './drafts'

export const INTENT_KEYS = ['informational', 'commercial', 'transactional'] as const
type IntentKey = (typeof INTENT_KEYS)[number]
export type Mix = Record<IntentKey, number>
const INTENT_LABEL: Record<IntentKey, string> = {
  informational: 'Informational',
  commercial: 'Commercial',
  transactional: 'Transactional',
}

/** Starting split: most buying questions are comparisons, with research and ready-to-buy either side. */
export const DEFAULT_MIX: Mix = { informational: 15, commercial: 70, transactional: 15 }

const QUICK_COUNTS = [10, 20, 30, 50] as const
export const MIN_COUNT = 5
export const MAX_COUNT = 100
const MAX_MARKETS = 5
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/** Whole-number counts per part that add up to `total` (largest remainder). */
function split(total: number, pcts: number[]) {
  const raw = pcts.map((p) => (total * p) / 100)
  const out = raw.map(Math.floor)
  let left = total - out.reduce((a, b) => a + b, 0)
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0])
  for (const [, i] of order) { if (left <= 0) break; out[i]++; left-- }
  return out
}

const COUNTRY_OPTIONS: ComboboxOption[] = UNIQUE_COUNTRIES.map((c) => ({
  value: c.code,
  label: c.name,
  icon: <span aria-hidden className="w-4 shrink-0 text-center text-sm leading-none">{c.flag}</span>,
  keywords: [c.code],
}))

function Section({ label, aside, hint, children, htmlFor }: {
  label: React.ReactNode
  aside?: React.ReactNode
  hint?: React.ReactNode
  htmlFor?: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex min-h-5 items-center justify-between gap-3">
        <Label htmlFor={htmlFor}>{label}</Label>
        {aside}
      </div>
      {children}
      {hint && <p className="text-xs text-foreground-secondary">{hint}</p>}
    </section>
  )
}

export function SetupStep(p: {
  count: number; setCount: (n: number) => void
  brandedPct: number; setBrandedPct: (n: number) => void
  brand: string
  setMix: (m: Mix) => void
  mix: Mix; mixTotal: number
  markets: Market[]; setMarkets: (m: Market[]) => void
  context: string; setContext: (s: string) => void
  limits: PromptLimits | null | undefined
}) {
  const room = roomLeft(p.limits)
  const [countDraft, setCountDraft] = useState(String(p.count))
  useEffect(() => { setCountDraft(String(p.count)) }, [p.count])
  const commitCount = () => {
    const n = Number(countDraft)
    const next = Number.isFinite(n) && countDraft.trim() ? clamp(Math.round(n), MIN_COUNT, MAX_COUNT) : p.count
    p.setCount(next)
    setCountDraft(String(next))
  }


  return (
    <div className="flex flex-col gap-7 pb-2">
      <Section
        label="How many prompts"
        htmlFor="discovery-count"
        aside={<PlanRoom limits={p.limits} />}
        hint={room != null && p.count > room
          ? `Your plan has room for ${room.toLocaleString()} more. You pick which to add after the research.`
          : `Between ${MIN_COUNT} and ${MAX_COUNT}. You review every prompt before anything is added.`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="icon" aria-label="Fewer" onClick={() => p.setCount(clamp(p.count - 5, MIN_COUNT, MAX_COUNT))} disabled={p.count <= MIN_COUNT}>
              <MinusIcon />
            </Button>
            <Input
              id="discovery-count"
              inputMode="numeric"
              value={countDraft}
              onChange={(e) => setCountDraft(e.target.value.replace(/[^0-9]/g, ''))}
              onBlur={commitCount}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitCount() } }}
              className="w-16 text-center tabular-nums"
            />
            <Button variant="secondary" size="icon" aria-label="More" onClick={() => p.setCount(clamp(p.count + 5, MIN_COUNT, MAX_COUNT))} disabled={p.count >= MAX_COUNT}>
              <PlusIcon />
            </Button>
          </div>
          <span className="h-5 w-px bg-border" aria-hidden />
          <SegmentedControl
            value={QUICK_COUNTS.includes(p.count as (typeof QUICK_COUNTS)[number]) ? String(p.count) : ''}
            onChange={(v) => p.setCount(Number(v))}
            options={QUICK_COUNTS.map((n) => ({ value: String(n), label: String(n) }))}
          />
        </div>
      </Section>

      <BrandingSection count={p.count} brandedPct={p.brandedPct} setBrandedPct={p.setBrandedPct} brand={p.brand} />

      <IntentSection count={p.count} mix={p.mix} setMix={p.setMix} total={p.mixTotal} />

      <MarketsSection markets={p.markets} setMarkets={p.setMarkets} />

      <Section label={<>Additional context<span className="font-normal text-muted-foreground">(optional)</span></>} htmlFor="discovery-context">
        <Textarea
          id="discovery-context"
          rows={3}
          value={p.context}
          maxLength={1000}
          onChange={(e) => p.setContext(e.target.value)}
          placeholder="E.g. focus on pricing and migration questions, we only serve the UK"
        />
      </Section>
    </div>
  )
}

/**
 * A split of the prompt count into parts that add up to 100%: one plain percent field per part with
 * the resulting prompt count under it. No bars; the numbers are the point.
 */
function PercentSplit({ parts, error }: {
  parts: { key: string; label: string; pct: number; count: number; onChange: (pct: number) => void }[]
  error?: string | null
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className={cn('grid gap-3', parts.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
        {parts.map((part) => (
          <label key={part.key} className="flex flex-col gap-1.5">
            <span className="text-xs text-foreground-secondary">{part.label}</span>
            <div className="relative">
              <Input
                inputMode="numeric"
                value={String(part.pct)}
                onChange={(e) => part.onChange(clamp(Number(e.target.value.replace(/[^0-9]/g, '')) || 0, 0, 100))}
                className="pr-7 tabular-nums"
                aria-label={`${part.label} percent`}
              />
              <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-sm text-muted-foreground">%</span>
            </div>
            <span className="text-xs tabular-nums text-muted-foreground">{part.count} {part.count === 1 ? 'prompt' : 'prompts'}</span>
          </label>
        ))}
      </div>
      {error && <p className="text-xs tabular-nums text-danger">{error}</p>}
    </div>
  )
}

function BrandingSection({ count, brandedPct, setBrandedPct, brand }: {
  count: number
  brandedPct: number
  setBrandedPct: (n: number) => void
  brand: string
}) {
  const [nonBranded, branded] = split(count, [100 - brandedPct, brandedPct])
  return (
    <Section
      label={(
        <span className="inline-flex items-center gap-1.5">
          Branded vs non-branded
          <InfoTip label="About branded prompts">
            Branded prompts name your brand (&ldquo;Is {brand} a good fit for a small team?&rdquo;). Most buyers ask without naming anyone.
          </InfoTip>
        </span>
      )}
    >
      <PercentSplit
        parts={[
          { key: 'non', label: 'Non-branded', pct: 100 - brandedPct, count: nonBranded, onChange: (v) => setBrandedPct(100 - v) },
          { key: 'branded', label: 'Branded', pct: brandedPct, count: branded, onChange: setBrandedPct },
        ]}
      />
    </Section>
  )
}

function IntentSection({ count, mix, setMix, total }: {
  count: number
  mix: Mix
  setMix: (m: Mix) => void
  total: number
}) {
  const counts = split(count, INTENT_KEYS.map((k) => mix[k] || 0))
  return (
    <Section
      label={(
        <span className="inline-flex items-center gap-1.5">
          Buyer intent
          <InfoTip label="About buyer intent">How far along the buyer is: learning, comparing, or ready to buy.</InfoTip>
        </span>
      )}
    >
      <PercentSplit
        parts={INTENT_KEYS.map((k, i) => ({
          key: k,
          label: INTENT_LABEL[k],
          pct: mix[k],
          count: total === 100 ? counts[i] : 0,
          onChange: (v: number) => setMix({ ...mix, [k]: v }),
        }))}
        error={total === 100 ? null : `Adds up to ${total}%. ${total < 100 ? `Add ${100 - total}` : `Take away ${total - 100}`} to make 100%.`}
      />
    </Section>
  )
}

function MarketsSection({ markets, setMarkets }: { markets: Market[]; setMarkets: (m: Market[]) => void }) {
  const update = (i: number, patch: Partial<Market>) =>
    setMarkets(markets.map((m, j) => (j === i ? { ...m, ...patch } : m)))
  const taken = new Set(markets.map((m) => m.country))

  return (
    <Section
      label="Markets"
      hint={markets.length > 1 ? 'Prompts are written in each market’s language and split evenly.' : 'Prompts are written for this country, in this language.'}
    >
      <div className="flex flex-col gap-2">
        {markets.map((m, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)_2rem] items-center gap-2">
            <Combobox
              options={COUNTRY_OPTIONS.filter((o) => o.value === m.country || !taken.has(o.value))}
              value={m.country}
              onValueChange={(country) => update(i, { country })}
              placeholder="Country"
              searchPlaceholder="Find a country"
              emptyMessage="No country matches that"
            />
            <Combobox
              options={LANGUAGE_OPTIONS}
              value={m.language}
              onValueChange={(language) => update(i, { language })}
              placeholder="Language"
              searchPlaceholder="Find a language"
              emptyMessage="No language matches that"
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label="Remove market"
              disabled={markets.length <= 1}
              onClick={() => setMarkets(markets.filter((_, j) => j !== i))}
            >
              <XMarkIcon />
            </Button>
          </div>
        ))}
      </div>
      {markets.length < MAX_MARKETS && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => setMarkets([...markets, { country: '', language: markets[0]?.language || 'en' }])}
        >
          <PlusIcon />
          Add market
        </Button>
      )}
    </Section>
  )
}
