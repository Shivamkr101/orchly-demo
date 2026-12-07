'use client'

/**
 * Client plumbing shared by every Organic query: the "keep the last answer on screen" rule, and the
 * gate that lets the dashboard's one-request first screen (/api/organic/overview) fill the widgets'
 * caches before they ask for themselves.
 */
import { createContext, useCallback, useContext, useState } from 'react'
import { hashKey, type QueryKey } from '@tanstack/react-query'

export function qs(workspaceSlug: string, params: Record<string, string>): string {
  return new URLSearchParams({ workspace: workspaceSlug, ...params }).toString()
}

/**
 * placeholderData that keeps the previous answer on screen only while it still describes the same
 * thing (same platform, same dimension), so a filter change dims the old numbers instead of blanking
 * them, but a switch to another dimension never shows keywords under a Pages header.
 */
export function keepPreviousIf(same: (prevKey: QueryKey) => boolean) {
  return <T,>(prev: T | undefined, prevQuery?: { queryKey: QueryKey }): T | undefined =>
    prev !== undefined && prevQuery && same(prevQuery.queryKey) ? prev : undefined
}

/**
 * While the overview request for the current view is in flight, the query keys it will fill. A widget
 * whose key is listed waits instead of fetching the same numbers again.
 */
export const OverviewGate = createContext<ReadonlySet<string>>(new Set())

/** False while the dashboard's overview request is about to fill this key. */
/** Whether the overview request is still in flight, for reads it answers under a key the page
    cannot know beforehand (the brand split, keyed by terms the same response brings). */
export function useOverviewPending(): boolean {
  return useContext(OverviewGate).size > 0
}

export function useNotGated(queryKey: QueryKey): boolean {
  const pending = useContext(OverviewGate)
  return pending.size === 0 || !pending.has(hashKey(queryKey))
}

/** Loading only with nothing to show; refreshing when older numbers stay on screen meanwhile. */
export function tableState(q: { data?: unknown; isPending: boolean; isPlaceholderData: boolean; isFetching: boolean }) {
  return { loading: q.isPending && !q.data, refreshing: q.isPlaceholderData }
}

/**
 * A table's page number that returns to 0 whenever `resetKey` (its dimension, filters, sort) changes.
 * Derived during render, not reset in an effect: an effect renders once with the stale page under
 * the new filters, which fetches a page nobody asked for and races the real one.
 */
export function useResettablePage(resetKey: string): [number, (page: number) => void] {
  const [state, setState] = useState({ key: resetKey, page: 0 })
  const page = state.key === resetKey ? state.page : 0
  const setPage = useCallback((p: number) => setState({ key: resetKey, page: p }), [resetKey])
  return [page, setPage]
}
