'use client'

/*
 * Search for the organic tables. Short lists (countries, devices, channels, events, groups) load
 * whole, up to ALL_ROWS, and are searched in the browser. Long lists (keywords, pages, sources) are
 * paged on the server, so the box becomes a "contains" filter on the request; searching only the
 * page on screen would miss every other row.
 */
import { useEffect, useState } from 'react'
import type { OrganicFilters } from '../report/useOrganicData'

/** The API's page-size cap: what a short list loads in one go. */
export const ALL_ROWS = 200

export type SearchField = 'query' | 'page' | 'source'

/** The box's text, and the same text once typing has paused, for the request. */
export function useServerSearch(delay = 300) {
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setSearch(input.trim()), delay)
    return () => clearTimeout(t)
  }, [input, delay])
  return { search, onSearchChange: setInput }
}

/** The page's filters plus the search, as the filter the server applies for that field. */
export function withSearch<F extends OrganicFilters>(filters: F, field: SearchField, search: string): F {
  if (!search) return filters
  if (field === 'source') return { ...filters, sourceContains: search }
  return { ...filters, text: [...filters.text, { field, op: 'contains', value: search }] }
}
