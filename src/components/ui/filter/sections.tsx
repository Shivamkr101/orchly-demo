'use client'
import { CheckIcon, ChevronDownIcon, MagnifyingGlassIcon, PlusIcon, XMarkIcon } from '@heroicons/react/24/outline'
import * as React from 'react'

import { cn } from '@/lib/utils'

import { Button, type ButtonProps } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { menuSearch } from '@/components/ui/menu-styles'
import { FilterPopover } from './primitives'
/**
 * SectionFilter: many kinds of filter in folding sections, drafted and applied together, with the rule and option bodies they are built from.
 */

/*
 * For a page whose filters are many and different in kind (text rules, presets, a segment, values):
 * one column of folding sections, each header saying what it holds ("2 countries", "Non-branded"),
 * so the whole filter reads at a glance without opening anything. Sections that hold something open
 * themselves; a search at the top opens the ones that match. Edits go to a draft and reach the page
 * on Apply, so a filter of four parts does not reload the page four times; Cancel, Escape or a click
 * outside drops it.
 *
 *   <SectionFilter
 *     value={filters}
 *     onApply={setFilters}
 *     reset={(d) => ({ ...d, text: [], quick: [] })}
 *     sections={[
 *       { key: 'keywords', label: 'Keywords', icon: ChatBubbleLeftIcon,
 *         active: (d) => d.text.length, summary: (d) => `${d.text.length} rules`,
 *         render: (d, set) => <FilterRules … /> },
 *     ]}
 *   />
 *
 * Section bodies are built from FilterRules and FilterOptions (list or pills), so every page's
 * filter reads the same.
 */
export interface FilterSection<D> {
  key: string
  label: string
  icon?: React.ComponentType<{ className?: string }>
  /** How many filters this section holds in the draft; counted by the button. */
  active?: (draft: D) => number
  /** What the section holds, in words, for its header ("Non-branded", "United States +2"). */
  summary?: (draft: D) => React.ReactNode
  /** Terms the search also matches (an option's name), so "pricing" opens Quick filters. */
  keywords?: string[]
  render: (draft: D, set: (next: D) => void) => React.ReactNode
}

export function SectionFilter<D>({
  value, onApply, sections, reset, count, align = 'start', size, label,
}: {
  /** The button's word. Default "Filter". */
  label?: React.ReactNode
  value: D
  onApply: (next: D) => void
  sections: FilterSection<D>[]
  /** The draft with this filter's parts cleared (the page may hold other state, like the date range). */
  reset: (draft: D) => D
  /** Applied filters, for the button. Defaults to the sections' counts on the applied value. */
  count?: number
  align?: 'start' | 'end'
  size?: ButtonProps['size']
}) {
  const [open, setOpen] = React.useState(false)
  const [draft, setDraft] = React.useState(value)
  const [query, setQuery] = React.useState('')
  const [opened, setOpened] = React.useState<Record<string, boolean>>({})

  const onOpenChange = (o: boolean) => {
    // Opening starts from what is applied, with the sections that hold something already open.
    if (o) {
      setDraft(value)
      setQuery('')
      // One or two sections open outright: there is nothing to scan past.
      setOpened(Object.fromEntries(sections.map((s) => [s.key, sections.length <= 2 || (s.active?.(value) ?? 0) > 0])))
    }
    setOpen(o)
  }
  const applied = count ?? sections.reduce((n, s) => n + (s.active?.(value) ?? 0), 0)
  const pending = sections.reduce((n, s) => n + (s.active?.(draft) ?? 0), 0)
  const changed = JSON.stringify(draft) !== JSON.stringify(value)

  const q = query.trim().toLowerCase()
  const matches = (s: FilterSection<D>) => !q || s.label.toLowerCase().includes(q) || !!s.keywords?.some((k) => k.toLowerCase().includes(q))
  const shown = sections.filter(matches)

  return (
    <FilterPopover
      count={applied}
      label={label}
      align={align}
      size={size}
      open={open}
      onOpenChange={onOpenChange}
      autoFocus={false}
      className="flex max-h-[min(40rem,calc(100vh-8rem))] w-[min(34rem,calc(100vw-2rem))] flex-col"
    >
      {sections.length > 3 && <label className={menuSearch}>
        <MagnifyingGlassIcon className="text-muted-foreground" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search filters…"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-foreground-secondary"
        />
      </label>}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain p-1.5">
        {!shown.length && <p className="px-3 py-4 text-sm text-foreground-secondary">No filters match “{query}”.</p>}
        {shown.map((s) => {
          const isOpen = q ? true : !!opened[s.key]
          const n = s.active?.(draft) ?? 0
          const Icon = s.icon
          return (
            <div key={s.key} className={cn('rounded-xl', isOpen && 'bg-subtle')}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpened((o) => ({ ...o, [s.key]: !isOpen }))}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left hover:bg-hover"
              >
                {Icon && <Icon className="size-4 shrink-0 text-foreground-secondary" />}
                <span className="shrink-0 text-sm text-foreground">{s.label}</span>
                <span className={cn('ml-auto min-w-0 truncate text-right text-xs', n ? 'text-foreground' : 'text-foreground-secondary')}>
                  {n ? s.summary?.(draft) ?? `${n} set` : 'Any'}
                </span>
                <ChevronDownIcon className={cn('size-4 shrink-0 text-foreground-secondary transition-transform', isOpen && 'rotate-180')} />
              </button>
              {isOpen && (
                <div className="flex flex-col gap-2 px-3 pt-0.5 pb-3">
                  {s.render(draft, setDraft)}
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-2">
        <Button variant="ghost" size="sm" disabled={!pending} onClick={() => setDraft(reset(draft))}>Clear all</Button>
        <Button variant="secondary" size="sm" className="ml-auto" onClick={() => setOpen(false)}>Cancel</Button>
        <Button size="sm" disabled={!changed} onClick={() => { onApply(draft); setOpen(false) }}>
          {changed ? `Apply${pending ? ` ${pending} filter${pending === 1 ? '' : 's'}` : ''}` : 'Apply'}
        </Button>
      </div>
    </FilterPopover>
  )
}

/* Text rules: "Keyword contains x", "Page doesn't contain /blog/" */

export type RuleOp = 'contains' | 'not_contains' | 'eq' | 'not_eq' | 'starts_with' | 'ends_with' | 'regex' | 'not_regex'
export interface TextRule { op: RuleOp; value: string }

export const RULE_OP_LABEL: Record<RuleOp, string> = {
  contains: 'Contains',
  not_contains: "Doesn't contain",
  eq: 'Is exactly',
  not_eq: "Isn't",
  starts_with: 'Starts with',
  ends_with: 'Ends with',
  regex: 'Matches regex',
  not_regex: "Doesn't match regex",
}

/**
 * A list of text rules for one field, every rule applied together (and). The operators offered are
 * the caller's: a field whose backend cannot run a regex does not offer one.
 */
export function FilterRules({
  rules, onChange, ops, placeholder = 'Value', addLabel = 'Add rule',
}: {
  rules: TextRule[]
  onChange: (next: TextRule[]) => void
  ops: RuleOp[]
  placeholder?: string
  addLabel?: string
}) {
  const shown = rules.length ? rules : [{ op: ops[0], value: '' }]
  const set = (i: number, patch: Partial<TextRule>) => onChange(shown.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const remove = (i: number) => onChange(shown.filter((_, j) => j !== i))
  return (
    <div className="flex flex-col gap-2">
      {shown.map((r, i) => (
        <div key={i} className="flex items-center gap-2">
          <Select value={r.op} onValueChange={(v) => set(i, { op: v as RuleOp })}>
            <SelectTrigger size="sm" className="w-44 shrink-0"><SelectValue /></SelectTrigger>
            <SelectContent>{ops.map((o) => <SelectItem key={o} value={o}>{RULE_OP_LABEL[o]}</SelectItem>)}</SelectContent>
          </Select>
          <Input
            size="sm"
            value={r.value}
            onChange={(e) => set(i, { value: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter' && r.value.trim()) onChange([...shown, { op: r.op, value: '' }]) }}
            placeholder={r.op === 'regex' || r.op === 'not_regex' ? 'e.g. ^(buy|order) ' : placeholder}
            className={cn(r.op === 'regex' || r.op === 'not_regex' ? 'font-mono' : undefined)}
          />
          <Button variant="ghost" size="icon-sm" aria-label="Remove rule" disabled={shown.length === 1 && !r.value} onClick={() => remove(i)}>
            <XMarkIcon />
          </Button>
        </div>
      ))}
      <Button variant="dashed" size="xs" className="self-start" onClick={() => onChange([...shown, { op: ops[0], value: '' }])}>
        <PlusIcon />{addLabel}
      </Button>
    </div>
  )
}

/** Rules with a value, the ones a page should apply. */
export const filledRules = (rules: TextRule[]) => rules.filter((r) => r.value.trim())

/* Pick lists: presets, values, a segment */

/** Lists this long get a search box. */
const SEARCH_FROM = 9

export interface FilterChoice {
  value: string
  label: React.ReactNode
  /** Muted, on the right: what the choice means ("Average position 4–10"). */
  hint?: React.ReactNode
  group?: string
  disabled?: boolean
  /** Why it is disabled, shown as the hint instead. */
  disabledReason?: string
}

/**
 * Checkboxes (or radios with `single`) with a hint on the right, grouped under headings, searchable
 * once the list is long. A group longer than `collapseAfter` shows its first rows and a "Show all".
 */
export function FilterOptions({
  options, selected, onChange, single, searchPlaceholder, collapseAfter = 0, variant = 'list',
}: {
  options: FilterChoice[]
  selected: string[]
  onChange: (next: string[]) => void
  single?: boolean
  searchPlaceholder?: string
  collapseAfter?: number
  /** list: checkbox rows with a hint each, for long or explained lists. pills: toggle chips, for a
      handful of short choices picked at a glance (presets, devices, a segment); the hint becomes the
      tooltip. */
  variant?: 'list' | 'pills'
}) {
  const [query, setQuery] = React.useState('')
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({})
  const q = query.trim().toLowerCase()
  const shown = q ? options.filter((o) => String(typeof o.label === 'string' ? o.label : o.value).toLowerCase().includes(q)) : options
  const groups = React.useMemo(() => {
    const map = new Map<string, FilterChoice[]>()
    for (const o of shown) map.set(o.group ?? '', [...(map.get(o.group ?? '') ?? []), o])
    return [...map.entries()]
  }, [shown])
  const toggle = (v: string) => {
    if (single) onChange(selected.includes(v) ? [] : [v])
    else onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v])
  }
  if (variant === 'pills') {
    return (
      <div className="flex flex-col gap-2">
        {groups.map(([group, opts]) => (
          <div key={group} className="flex flex-col gap-1.5">
            {group && <p className="text-xs text-foreground-secondary">{group}</p>}
            <div className="flex flex-wrap gap-1.5">
              {opts.map((o) => {
                const on = selected.includes(o.value)
                const off = o.disabled && !on
                return (
                  <button
                    key={o.value}
                    type="button"
                    aria-pressed={on}
                    disabled={off}
                    title={off ? o.disabledReason : typeof o.hint === 'string' ? o.hint : undefined}
                    onClick={() => toggle(o.value)}
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xm transition-colors',
                      on ? 'border-foreground bg-foreground text-background' : 'border-border bg-background text-foreground hover:border-border-emphasis',
                      off && 'cursor-not-allowed opacity-45 hover:border-border',
                    )}
                  >
                    {on && <CheckIcon className="size-3.5" />}
                    {o.label}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-1">
      {options.length >= SEARCH_FROM && (
        <Input size="sm" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={searchPlaceholder ?? 'Search'} className="mb-2" />
      )}
      {!shown.length && <p className="py-2 text-sm text-foreground-secondary">Nothing matches</p>}
      <div className={cn('flex flex-col', options.length >= SEARCH_FROM && 'max-h-64 overflow-y-auto')}>
      {groups.map(([group, opts]) => {
        const limit = collapseAfter && !q && !expanded[group] ? collapseAfter : opts.length
        return (
          <div key={group} className="flex flex-col">
            {group && <p className="pt-3 pb-1 text-xs text-foreground-secondary">{group}</p>}
            {opts.slice(0, limit).map((o) => {
              const checked = selected.includes(o.value)
              return (
                <label
                  key={o.value}
                  className={cn(
                    '-mx-2 flex min-h-9 items-center gap-3 rounded-lg px-2 text-sm',
                    o.disabled && !checked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-accent',
                  )}
                >
                  <Checkbox
                    checked={checked}
                    disabled={o.disabled && !checked}
                    onCheckedChange={() => toggle(o.value)}
                    className={single ? 'rounded-full' : undefined}
                  />
                  <span className="min-w-0 flex-1 truncate text-foreground">{o.label}</span>
                  {(o.disabled && !checked ? o.disabledReason : o.hint) && (
                    <span className="max-w-[55%] shrink-0 truncate text-right text-xs text-foreground-secondary">{o.disabled && !checked ? o.disabledReason : o.hint}</span>
                  )}
                </label>
              )
            })}
            {opts.length > limit && (
              <Button variant="link" size="xs" className="self-start" onClick={() => setExpanded((e) => ({ ...e, [group]: true }))}>
                Show all {opts.length}
              </Button>
            )}
          </div>
        )
      })}
      </div>
    </div>
  )
}
