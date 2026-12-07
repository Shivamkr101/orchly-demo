'use client'
import React, { useMemo } from 'react'
import { useParams } from 'next/navigation'
import {
  ChatBubbleLeftEllipsisIcon, ComputerDesktopIcon, DocumentTextIcon, FolderIcon, GlobeAltIcon, BoltIcon,
  ArrowTrendingUpIcon, RectangleGroupIcon, Squares2X2Icon, TagIcon,
} from '@heroicons/react/24/outline'
import {
  FilterChips, FilterOptions, FilterRules, RULE_OP_LABEL, SectionFilter, filledRules,
  type FilterChipItem, type FilterSection, type RuleOp, type TextRule,
} from '@/components/ui/filter'
import { Input } from '@/components/ui/input'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import type { DateRange } from 'react-day-picker'
import { type TextFilter, type TextOp, type BrandedMode } from './useGscData'
import type { OrganicFilters } from '../report/useOrganicData'
import type { Platform } from '../report/metrics'
import { QUICK_FILTERS, quickFilter } from '../shared/quickFilters'
import { countryFlag, countryName, countryOptions } from '../overview/countries'
import { useOrganicSettings } from '../overview/segments'
import { utcDay } from '@/lib/dates/utc'

const DEVICES = ['desktop', 'mobile', 'tablet']
const CHANNELS = ['Direct', 'Organic Search', 'Paid Search', 'Organic Social', 'Paid Social', 'Email', 'Referral', 'Display', 'Affiliates', 'Cross-network', 'Organic Video', 'Unassigned']
const OP_LABEL: Record<TextOp, string> = { contains: 'contains', not_contains: "doesn't contain", eq: 'is', not_eq: 'is not' }
const ND_PRESETS = new Set(['7d', '14d', '30d', '90d'])

function computeDates(value: string): { from: string; to: string } | null {
  const today = new Date()
  if (value === 'today') return { from: utcDay(today), to: utcDay(today) }
  if (value === 'thisMonth') return { from: utcDay(new Date(today.getFullYear(), today.getMonth(), 1)), to: utcDay(today) }
  if (value === 'lastMonth') return { from: utcDay(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: utcDay(new Date(today.getFullYear(), today.getMonth(), 0)) }
  return null
}

/*
 * What each platform's backend can apply, so the panel never offers a filter that would be ignored.
 * Search Console takes every text operator here plus segments and quick filters; Bing the text
 * operators; Analytics and Combined a page "contains" / "is" and their own source and channel.
 * Regex, starts / ends with, position and the metric quick filters come with the pipe changes.
 */
type SectionKey = 'branded' | 'query' | 'page' | 'quick' | 'cluster' | 'group' | 'country' | 'device' | 'source' | 'channel'
const SECTIONS_BY_PLATFORM: Record<Platform, SectionKey[]> = {
  gsc: ['branded', 'query', 'page', 'quick', 'cluster', 'group', 'country', 'device'],
  bing: ['query', 'page'],
  ga4: ['page', 'country', 'device', 'source', 'channel'],
  both: ['page', 'country', 'device', 'source', 'channel'],
}
const TEXT_OPS: Record<Platform, RuleOp[]> = {
  gsc: ['contains', 'not_contains', 'eq', 'not_eq'],
  bing: ['contains', 'not_contains', 'eq', 'not_eq'],
  ga4: ['contains', 'eq'],
  both: ['contains'],
}

const toRules = (text: TextFilter[], field: 'query' | 'page'): TextRule[] => text.filter((t) => t.field === field).map((t) => ({ op: t.op as RuleOp, value: t.value }))
const withRules = (text: TextFilter[], field: 'query' | 'page', rules: TextRule[]): TextFilter[] => [
  ...text.filter((t) => t.field !== field),
  // The text ops the server runs today map one to one; empty rows are drafts, not filters.
  ...rules.map((r) => ({ field, op: r.op as TextOp, value: r.value })),
]

/** "United States +2": the first value, then how many more. */
const listSummary = (items: string[]) => (items.length ? `${items[0]}${items.length > 1 ? ` +${items.length - 1}` : ''}` : '')
/** "Contains “amazon” +1" */
const ruleSummary = (rules: TextRule[]) => {
  const f = filledRules(rules)
  return f.length ? `${RULE_LABEL[f[0].op]} “${f[0].value}”${f.length > 1 ? ` +${f.length - 1}` : ''}` : ''
}
const RULE_LABEL = RULE_OP_LABEL

/** A note when two rules of the same kind are on one field: the server keeps one of each for now. */
function DuplicateNote({ rules }: { rules: TextRule[] }) {
  const ops = filledRules(rules).map((r) => r.op)
  if (new Set(ops).size === ops.length) return null
  return <p className="mt-2 text-xs text-foreground-secondary">Two rules of the same kind: only the last one applies for now.</p>
}

interface Props {
  platform: Platform
  filters: OrganicFilters
  onChange: (next: OrganicFilters) => void
}

export const GscFilterBar: React.FC<Props> = ({ platform, filters, onChange }) => {
  const workspaceSlug = useParams().workspaceSlug as string
  const settings = useOrganicSettings(workspaceSlug)
  const clusters = settings.data?.clusters ?? []
  const groups = settings.data?.groups ?? []
  const countries = useMemo(() => countryOptions(), [])

  const set = (patch: Partial<OrganicFilters>) => onChange({ ...filters, ...patch })
  const keys = SECTIONS_BY_PLATFORM[platform]
  const ops = TEXT_OPS[platform]

  /* Quick filters, a cluster and "Branded only" each narrow the keywords by one "contains any" list,
     and the Search Console query takes one such list; so they do not combine yet (regex will lift it). */
  const usesAnyList = (d: OrganicFilters) => ({ quick: (d.quick?.length ?? 0) > 0, cluster: !!d.clusterId, brandedOnly: d.brandedMode === 'branded' })

  const all: Record<SectionKey, FilterSection<OrganicFilters>> = {
    branded: {
      key: 'branded', label: 'Branded / non-branded', icon: TagIcon,
      active: (d) => (d.brandedMode !== 'all' ? 1 : 0),
      summary: (d) => (d.brandedMode === 'branded' ? 'Branded only' : 'Non-branded'),
      render: (d, setD) => {
        const any = usesAnyList(d)
        return (
          <>
            <FilterOptions
              variant="pills"
              single
              selected={d.brandedMode === 'all' ? [] : [d.brandedMode]}
              onChange={(v) => setD({ ...d, brandedMode: (v[0] as BrandedMode) ?? 'all' })}
              options={[
                { value: 'non_branded', label: 'Non-branded', hint: 'What your SEO work wins' },
                { value: 'branded', label: 'Branded only', hint: 'People who already know you', disabled: any.quick || any.cluster, disabledReason: 'Not with a quick filter or cluster yet' },
              ]}
            />
            {(settings.data?.branded.length ?? 0) === 0 && <p className="mt-2 text-xs text-foreground-secondary">No brand terms yet. Add them from the Branded vs non-branded card.</p>}
          </>
        )
      },
    },
    query: {
      key: 'query', label: 'Keywords', icon: ChatBubbleLeftEllipsisIcon,
      active: (d) => filledRules(toRules(d.text, 'query')).length,
      summary: (d) => ruleSummary(toRules(d.text, 'query')),
      render: (d, setD) => (
        <>
          <FilterRules ops={ops} rules={toRules(d.text, 'query')} onChange={(r) => setD({ ...d, text: withRules(d.text, 'query', r) })} placeholder="e.g. pricing" />
          <DuplicateNote rules={toRules(d.text, 'query')} />
        </>
      ),
    },
    page: {
      key: 'page', label: 'Pages', icon: DocumentTextIcon,
      active: (d) => filledRules(toRules(d.text, 'page')).length,
      summary: (d) => ruleSummary(toRules(d.text, 'page')),
      render: (d, setD) => (
        <>
          <FilterRules ops={ops} rules={toRules(d.text, 'page')} onChange={(r) => setD({ ...d, text: withRules(d.text, 'page', r) })} placeholder="e.g. /blog/" />
          <DuplicateNote rules={toRules(d.text, 'page')} />
        </>
      ),
    },
    quick: {
      key: 'quick', label: 'Quick filters', icon: BoltIcon,
      keywords: QUICK_FILTERS.map((q) => q.label),
      active: (d) => d.quick?.length ?? 0,
      summary: (d) => listSummary((d.quick ?? []).map((k) => quickFilter(k)?.label ?? k)),
      render: (d, setD) => {
        const any = usesAnyList(d)
        const blocked = any.cluster || any.brandedOnly
        return (
          <>
            <FilterOptions
              variant="pills"
              selected={d.quick ?? []}
              onChange={(v) => setD({ ...d, quick: v })}
              options={QUICK_FILTERS.map((q) => ({ value: q.key, label: q.label, hint: q.hint, group: q.group, disabled: blocked, disabledReason: 'Not with a cluster or Branded only yet' }))}
            />
          </>
        )
      },
    },
    cluster: {
      key: 'cluster', label: 'Topic clusters', icon: RectangleGroupIcon,
      keywords: clusters.map((c) => c.name),
      active: (d) => (d.clusterId ? 1 : 0),
      summary: (d) => clusters.find((c) => c.id === d.clusterId)?.name ?? '1 cluster',
      render: (d, setD) => {
        const any = usesAnyList(d)
        return (
          <>
            {clusters.length === 0
              ? <p className="text-sm text-foreground-secondary">No clusters yet. Create one from the Topic clusters card.</p>
              : <FilterOptions variant="pills" single selected={d.clusterId ? [d.clusterId] : []} onChange={(v) => setD({ ...d, clusterId: v[0] })}
                  options={clusters.map((c) => ({ value: c.id, label: c.name, hint: c.keywords.slice(0, 3).join(', '), disabled: any.quick, disabledReason: 'Not with a quick filter yet' }))} />}
          </>
        )
      },
    },
    group: {
      key: 'group', label: 'Content groups', icon: FolderIcon,
      keywords: groups.map((g) => g.name),
      active: (d) => (d.groupId ? 1 : 0),
      summary: (d) => groups.find((g) => g.id === d.groupId)?.name ?? '1 group',
      render: (d, setD) => (
        <>
          {groups.length === 0
            ? <p className="text-sm text-foreground-secondary">No groups yet. Create one from the Content groups card.</p>
            : <FilterOptions variant="pills" single selected={d.groupId ? [d.groupId] : []} onChange={(v) => setD({ ...d, groupId: v[0] })}
                options={groups.map((g) => ({ value: g.id, label: g.name, hint: g.rules.map((r) => r.value).slice(0, 2).join(', ') }))} />}
        </>
      ),
    },
    country: {
      key: 'country', label: 'Country', icon: GlobeAltIcon,
      active: (d) => d.country.length,
      summary: (d) => listSummary(d.country.map(countryName)),
      render: (d, setD) => (
        <>
          <FilterOptions searchPlaceholder="Search countries" selected={d.country} onChange={(v) => setD({ ...d, country: v })}
            options={countries.map((c) => ({ value: c.value, label: <span className="inline-flex items-center gap-2">{c.flag && <span aria-hidden>{c.flag}</span>}{c.label}</span> }))} />
        </>
      ),
    },
    device: {
      key: 'device', label: 'Device', icon: ComputerDesktopIcon,
      active: (d) => d.device.length,
      summary: (d) => listSummary(d.device.map((x) => x[0].toUpperCase() + x.slice(1))),
      render: (d, setD) => (
        <>
          <FilterOptions variant="pills" selected={d.device} onChange={(v) => setD({ ...d, device: v })} options={DEVICES.map((x) => ({ value: x, label: <span className="capitalize">{x}</span> }))} />
        </>
      ),
    },
    source: {
      key: 'source', label: 'Source', icon: ArrowTrendingUpIcon,
      active: (d) => (d.sourceContains ? 1 : 0),
      summary: (d) => `Contains “${d.sourceContains}”`,
      render: (d, setD) => (
        <>
          <Input size="sm" value={d.sourceContains ?? ''} onChange={(e) => setD({ ...d, sourceContains: e.target.value || undefined })} placeholder="Source contains…" />
        </>
      ),
    },
    channel: {
      key: 'channel', label: 'Channel', icon: Squares2X2Icon,
      active: (d) => d.channel?.length ?? 0,
      summary: (d) => listSummary(d.channel ?? []),
      render: (d, setD) => (
        <>
          <FilterOptions variant="pills" selected={d.channel ?? []} onChange={(v) => setD({ ...d, channel: v })} options={CHANNELS.map((c) => ({ value: c, label: c }))} />
        </>
      ),
    },
  }
  const sections = keys.map((k) => all[k])

  /* What Apply hands the page: rules without a value are dropped, and filters this platform cannot
     apply are not kept around unseen. */
  const clean = (d: OrganicFilters): OrganicFilters => ({ ...d, text: d.text.filter((t) => t.value.trim()).map((t) => ({ ...t, value: t.value.trim() })) })
  const reset = (d: OrganicFilters): OrganicFilters => ({ ...d, text: [], country: [], device: [], sourceContains: undefined, channel: [], quick: [], clusterId: undefined, groupId: undefined, brandedMode: 'all' })

  // The applied filters, one chip each.
  const chips: FilterChipItem[] = [
    ...(filters.brandedMode !== 'all' ? [{ key: 'branded', field: 'Search', op: 'is', value: filters.brandedMode === 'branded' ? 'Branded' : 'Non-branded', onRemove: () => set({ brandedMode: 'all' }) }] : []),
    ...filters.text.map((t, i) => ({
      key: `t-${i}`, field: t.field === 'query' ? 'Keyword' : 'Page', op: OP_LABEL[t.op], value: t.value,
      onRemove: () => set({ text: filters.text.filter((_, idx) => idx !== i) }),
    })),
    ...(filters.quick ?? []).map((k) => ({ key: `q-${k}`, field: 'Quick filter', value: quickFilter(k)?.label ?? k, onRemove: () => set({ quick: (filters.quick ?? []).filter((x) => x !== k) }) })),
    ...(filters.clusterId ? [{ key: 'cluster', field: 'Cluster', op: 'is', value: clusters.find((c) => c.id === filters.clusterId)?.name ?? 'Topic cluster', onRemove: () => set({ clusterId: undefined }) }] : []),
    ...(filters.groupId ? [{ key: 'group', field: 'Group', op: 'is', value: groups.find((g) => g.id === filters.groupId)?.name ?? 'Content group', onRemove: () => set({ groupId: undefined }) }] : []),
    ...filters.country.map((c) => ({
      key: `c-${c}`, field: 'Country', op: 'is', value: <span className="inline-flex items-center gap-1.5">{countryFlag(c) && <span aria-hidden>{countryFlag(c)}</span>}{countryName(c)}</span>,
      onRemove: () => set({ country: filters.country.filter((x) => x !== c) }),
    })),
    ...filters.device.map((d) => ({
      key: `d-${d}`, field: 'Device', op: 'is', value: <span className="capitalize">{d}</span>,
      onRemove: () => set({ device: filters.device.filter((x) => x !== d) }),
    })),
    ...(filters.sourceContains ? [{ key: 'source', field: 'Source', op: 'contains', value: filters.sourceContains, onRemove: () => set({ sourceContains: undefined }) }] : []),
    ...(filters.channel ?? []).map((c) => ({ key: `ch-${c}`, field: 'Channel', op: 'is', value: c, onRemove: () => set({ channel: (filters.channel ?? []).filter((x) => x !== c) }) })),
  ]

  const handleDate = (val: string, customRange?: DateRange) => {
    if (val === 'custom' && customRange?.from && customRange?.to) set({ range: 'custom', customRange: { from: utcDay(customRange.from), to: utcDay(customRange.to) } })
    else if (ND_PRESETS.has(val)) set({ range: val, customRange: undefined })
    else set({ range: val, customRange: computeDates(val) ?? undefined })
  }
  const pickerCustom: DateRange | undefined = filters.customRange ? { from: new Date(filters.customRange.from), to: new Date(filters.customRange.to) } : undefined

  return (
    <div className="flex items-center justify-between gap-4 flex-wrap">
      <div className="flex items-center gap-2 flex-wrap">
        <SectionFilter
          key={platform}
          value={filters}
          onApply={(d) => onChange(clean(d))}
          reset={reset}
          count={chips.length}
          sections={sections}
        />
        <FilterChips chips={chips} onClearAll={() => onChange(reset(filters))} />
      </div>
      <DateRangePicker value={filters.range} onChange={handleDate} customDateRange={pickerCustom} className="w-auto" />
    </div>
  )
}
