'use client'

import * as React from 'react'

import { type ButtonProps } from '@/components/ui/button'

import { Input } from '@/components/ui/input'

import { FilterChips, type FilterChipItem } from './primitives'
import { FilterOptions, FilterRules, SectionFilter, type FilterSection, type RuleOp } from './sections'
/** ConditionFilter: field, operator and typed value, and the matcher that applies them. */

export type FilterOp = 'contains' | 'not_contains' | 'is' | 'is_not' | 'gte' | 'lte'

export interface FilterField {
  key: string
  label: string
  /** text = free entry with contains/is; select = one of `options`; number = numeric threshold. */
  kind: 'text' | 'select' | 'number'
  options?: { value: string; label: string }[]
  /** Overrides the default operators offered for the kind. */
  ops?: FilterOp[]
  unit?: string
}

export interface ActiveFilter {
  field: string
  op: FilterOp
  value: string
}

const OP_LABEL: Record<FilterOp, string> = {
  contains: 'contains',
  not_contains: 'does not contain',
  is: 'is',
  is_not: 'is not',
  gte: 'at least',
  lte: 'at most',
}

const DEFAULT_OPS: Record<FilterField['kind'], FilterOp[]> = {
  text: ['contains', 'not_contains'],
  select: ['is', 'is_not'],
  number: ['gte', 'lte'],
}

/**
 * A one-row form (field, operator, value, Apply) behind a Filter button, driven by a field spec, so
 * any table can declare what is filterable without this knowing the domain. Pair with
 * ConditionChips under the toolbar.
 */
const TO_RULE: Partial<Record<FilterOp, RuleOp>> = { contains: 'contains', not_contains: 'not_contains', is: 'eq', is_not: 'not_eq' }
const FROM_RULE: Partial<Record<RuleOp, FilterOp>> = { contains: 'contains', not_contains: 'not_contains', eq: 'is', not_eq: 'is_not' }

export function ConditionFilter({
  fields, filters, onChange, align = 'end', size,
}: {
  fields: FilterField[]
  filters: ActiveFilter[]
  onChange: (next: ActiveFilter[]) => void
  align?: 'start' | 'end'
  size?: ButtonProps['size']
}) {
  /* The SectionFilter look: a field per section. Text fields take rules; a select field its options
     as pills ("is"); a number field an at-least / at-most pair. */
  const others = (d: ActiveFilter[], key: string) => d.filter((f) => f.field !== key)
  const sections: FilterSection<ActiveFilter[]>[] = fields.map((field) => {
    const ops = field.ops ?? DEFAULT_OPS[field.kind]
    const mine = (d: ActiveFilter[]) => d.filter((f) => f.field === field.key)
    const base = {
      key: field.key,
      label: field.label,
      keywords: field.options?.map((o) => o.label),
      active: (d: ActiveFilter[]) => mine(d).filter((f) => f.value.trim()).length,
      summary: (d: ActiveFilter[]) => {
        const f = mine(d).filter((x) => x.value.trim())
        if (!f.length) return ''
        const shown = field.options?.find((o) => o.value === f[0].value)?.label ?? f[0].value
        return `${OP_LABEL[f[0].op]} ${shown}${field.unit ?? ''}${f.length > 1 ? ` +${f.length - 1}` : ''}`
      },
    }
    if (field.kind === 'select') {
      return {
        ...base,
        render: (d, set) => (
          <FilterOptions
            variant={(field.options?.length ?? 0) <= 8 ? 'pills' : 'list'}
            single
            selected={mine(d).filter((f) => f.op === 'is').map((f) => f.value)}
            onChange={(v) => set([...others(d, field.key), ...v.map((value) => ({ field: field.key, op: 'is' as FilterOp, value }))])}
            options={(field.options ?? []).map((o) => ({ value: o.value, label: o.label }))}
          />
        ),
      }
    }
    if (field.kind === 'number') {
      const valueOf = (d: ActiveFilter[], op: FilterOp) => mine(d).find((f) => f.op === op)?.value ?? ''
      const setOp = (d: ActiveFilter[], op: FilterOp, value: string) =>
        [...d.filter((f) => !(f.field === field.key && f.op === op)), ...(value.trim() ? [{ field: field.key, op, value }] : [])]
      return {
        ...base,
        render: (d, set) => (
          <div className="flex items-center gap-2">
            {ops.map((op) => (
              <label key={op} className="flex flex-1 items-center gap-2 text-xs text-foreground-secondary">
                <span className="shrink-0">{OP_LABEL[op][0].toUpperCase() + OP_LABEL[op].slice(1)}</span>
                <Input size="sm" type="number" value={valueOf(d, op)} onChange={(e) => set(setOp(d, op, e.target.value))} placeholder="0" />
                {field.unit && <span className="shrink-0">{field.unit}</span>}
              </label>
            ))}
          </div>
        ),
      }
    }
    return {
      ...base,
      render: (d, set) => (
        <FilterRules
          ops={ops.map((o) => TO_RULE[o]).filter((o): o is RuleOp => !!o)}
          rules={mine(d).map((f) => ({ op: TO_RULE[f.op] ?? 'contains', value: f.value }))}
          onChange={(rules) => set([...others(d, field.key), ...rules.map((r) => ({ field: field.key, op: FROM_RULE[r.op] ?? 'contains', value: r.value }))])}
        />
      ),
    }
  })
  return (
    <SectionFilter
      align={align}
      size={size}
      value={filters}
      // Rules left empty are drafts, not filters.
      onApply={(d) => onChange(d.filter((f) => f.value.trim()).map((f) => ({ ...f, value: f.value.trim() })))}
      reset={() => []}
      count={filters.length}
      sections={sections}
    />
  )
}

/** A ConditionFilter's applied filters as FilterChips. Renders nothing when none. */
export function ConditionChips({
  fields, filters, onChange, className,
}: {
  fields: FilterField[]
  filters: ActiveFilter[]
  onChange: (next: ActiveFilter[]) => void
  className?: string
}) {
  const chips: FilterChipItem[] = filters.map((f, i) => {
    const def = fields.find((x) => x.key === f.field)
    const shown = def?.options?.find((o) => o.value === f.value)?.label ?? f.value
    return {
      key: `${f.field}-${f.op}-${i}`,
      field: def?.label ?? f.field,
      op: OP_LABEL[f.op],
      value: `${shown}${def?.unit ?? ''}`,
      onRemove: () => onChange(filters.filter((_, idx) => idx !== i)),
    }
  })
  return <FilterChips chips={chips} onClearAll={() => onChange([])} className={className} />
}

/** Apply active filters to rows. `get` maps a field key to that row's comparable value. */
export function applyFilters<T>(rows: T[], filters: ActiveFilter[], get: (row: T, field: string) => unknown): T[] {
  if (!filters.length) return rows
  return rows.filter((row) => filters.every((f) => {
    const raw = get(row, f.field)
    if (f.op === 'gte' || f.op === 'lte') {
      const n = Number(raw)
      const target = Number(f.value)
      if (Number.isNaN(n) || Number.isNaN(target)) return false
      return f.op === 'gte' ? n >= target : n <= target
    }
    const text = String(raw ?? '').toLowerCase()
    const needle = f.value.toLowerCase()
    switch (f.op) {
      case 'contains': return text.includes(needle)
      case 'not_contains': return !text.includes(needle)
      case 'is': return text === needle
      case 'is_not': return text !== needle
      default: return true
    }
  }))
}
