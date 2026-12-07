'use client'

import * as React from 'react'

import { type ButtonProps } from '@/components/ui/button'

import { FilterChips, type FilterChipItem } from './primitives'
import { FilterOptions, SectionFilter, type FilterSection } from './sections'
/** FacetFilter: pick values from lists, many facets behind one button. */

/*
 * Many value filters behind one Filter button, so a table toolbar never wraps. With several facets
 * the popover is two panes (facets left with their ticked counts, options right, grouped and
 * searchable when long); with one facet it is just that facet's options.
 *
 *   const [sel, setSel] = useState<FacetSelection>({})
 *   <DataTable
 *     toolbarRight={<FacetFilter facets={facets} value={sel} onChange={setSel} />}
 *     subToolbar={<FacetChips facets={facets} value={sel} onChange={setSel} />}
 *   />
 */
interface FacetOption {
  value: string
  label: string
  /** Rows this option would give; shown on the right. */
  count?: number
  /** Options sharing a group render under one heading. */
  group?: string
}

export interface Facet {
  key: string
  label: string
  options: FacetOption[]
  /** One value at most (a folder); picking another replaces it. */
  single?: boolean
}

/** Ticked values per facet key. A missing or empty list is no filter. */
export type FacetSelection = Record<string, string[]>


export const activeFacetCount = (value: FacetSelection) =>
  Object.values(value).reduce((n, v) => n + (v?.length ?? 0), 0)

export function FacetFilter({
  facets, value, onChange, label = 'Filter', align = 'end', size,
}: {
  facets: Facet[]
  value: FacetSelection
  onChange: (next: FacetSelection) => void
  label?: string
  align?: 'start' | 'end'
  size?: ButtonProps['size']
}) {
  /* The SectionFilter look: a facet per section, its options as pills when they are few and short
     (a status, a type) and as a searchable list with counts when they are many or long. */
  const sections: FilterSection<FacetSelection>[] = facets.map((f) => {
    const pills = f.options.length <= 8 && f.options.every((o) => o.label.length <= 28)
    return {
      key: f.key,
      label: f.label,
      keywords: f.options.map((o) => o.label),
      active: (d) => d[f.key]?.length ?? 0,
      summary: (d) => {
        const picked = (d[f.key] ?? []).map((v) => f.options.find((o) => o.value === v)?.label ?? v)
        return picked.length ? `${picked[0]}${picked.length > 1 ? ` +${picked.length - 1}` : ''}` : ''
      },
      render: (d, set) => (
        <FilterOptions
          variant={pills ? 'pills' : 'list'}
          single={f.single}
          selected={d[f.key] ?? []}
          onChange={(v) => set({ ...d, [f.key]: v })}
          searchPlaceholder={`Search ${f.label.toLowerCase()}`}
          options={f.options.map((o) => ({ value: o.value, label: pills && o.count !== undefined ? `${o.label} · ${o.count.toLocaleString()}` : o.label, hint: o.count?.toLocaleString(), group: o.group }))}
        />
      ),
    }
  })
  return <SectionFilter label={label} align={align} size={size} value={value} onApply={onChange} reset={() => ({})} sections={sections} />
}

/** A FacetFilter's ticked options as FilterChips. Renders nothing when none. */
export function FacetChips({
  facets, value, onChange, className,
}: {
  facets: Facet[]
  value: FacetSelection
  onChange: (next: FacetSelection) => void
  className?: string
}) {
  const chips: FilterChipItem[] = facets.flatMap((f) =>
    (value[f.key] ?? []).map((v) => {
      // A value the facet no longer offers still shows, so it can be removed.
      const label = f.options.find((o) => o.value === v)?.label ?? v
      return {
        key: `${f.key}:${v}`,
        field: f.label,
        value: label,
        removeLabel: `Remove ${label} filter`,
        onRemove: () => onChange({ ...value, [f.key]: (value[f.key] ?? []).filter((x) => x !== v) }),
      }
    }),
  )
  return <FilterChips chips={chips} onClearAll={() => onChange({})} className={className} />
}
