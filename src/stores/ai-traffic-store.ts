import { create } from 'zustand'
import type { DateRange } from 'react-day-picker'
import { toDay } from '@/lib/dates/calendar'

/**
 * AI Traffic filters and connection state, shared by the page and its tab-row header.
 *
 * The header is handed to the layout once per page mount (usePageLayout keeps it in a ref), so it
 * never re-renders from the page's props: controls gated on the async connection check stayed hidden
 * after a tab switch until a reload. Reading from this store re-renders the header directly, and the
 * filters carry over when moving between tabs.
 */
interface AITrafficStore {
  platformFilter: string
  dateRange: string
  customDateRange?: DateRange
  /** Slug of the workspace whose tracking is known to be connected, so a stale value from another workspace never shows the controls. */
  connectedSlug: string | null
  setPlatformFilter: (value: string) => void
  setDateRange: (value: string, custom?: DateRange) => void
  setConnected: (slug: string, connected: boolean) => void
}

export const useAITrafficStore = create<AITrafficStore>((set) => ({
  platformFilter: 'all',
  dateRange: '14d',
  customDateRange: undefined,
  connectedSlug: null,
  setPlatformFilter: (platformFilter) => set({ platformFilter }),
  setDateRange: (dateRange, customDateRange) => set({ dateRange, customDateRange }),
  setConnected: (slug, connected) =>
    set((s) => ({ connectedSlug: connected ? slug : s.connectedSlug === slug ? null : s.connectedSlug })),
}))

/**
 * A preset ('7d', '14d', '30d', '90d') or custom range as yyyy-MM-dd bounds, ending today for
 * presets. Local calendar days (toDay), never toISOString(), which shifted the window by a day for
 * anyone far from UTC and gave two tabs different query keys for the same pick.
 */
export function resolveDateRange(dateRange: string, from?: number, to?: number, now = Date.now()): { startDate: string; endDate: string } {
  const day = (t: number) => toDay(new Date(t))
  if (from && to) return { startDate: day(from), endDate: day(to) }
  const days = dateRange === '7d' ? 7 : dateRange === '14d' ? 14 : dateRange === '30d' ? 30 : 90
  return { startDate: day(now - days * 86400000), endDate: day(now) }
}
