import { create } from 'zustand'
import type { DateRange } from 'react-day-picker'

/**
 * Shopping's filters. They live here, not in a component, so switching tabs or opening a product
 * and coming back keeps them. The active tab is not here: it is the URL (useShoppingTab), so a direct
 * load never renders one tab before switching to another.
 */
interface ShoppingStore {
  topic: string
  setTopic: (v: string) => void
  platform: string
  setPlatform: (v: string) => void
  dateRange: string
  customRange: DateRange | undefined
  setDateRange: (v: string, custom?: DateRange) => void
  granularity: string
  setGranularity: (v: string) => void
}

export const useShoppingStore = create<ShoppingStore>((set) => ({
  topic: 'all',
  setTopic: (topic) => set({ topic }),
  platform: 'all',
  setPlatform: (platform) => set({ platform }),
  dateRange: '14d',
  customRange: undefined,
  setDateRange: (dateRange, custom) => set(custom ? { dateRange, customRange: custom } : { dateRange }),
  granularity: 'day',
  setGranularity: (granularity) => set({ granularity }),
}))
