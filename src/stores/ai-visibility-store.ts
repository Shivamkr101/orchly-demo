import { create } from 'zustand'
import type { DateRange } from 'react-day-picker'

/**
 * The AI Visibility section's filters: one copy for every tab, so switching tabs keeps the date,
 * topic, platform, simulated brand and comparison set. The tab itself is read from the URL.
 *
 * Kept per workspace: topic ids and brands belong to one workspace, so a workspace switch starts
 * from the defaults again (see `useSectionFilters`).
 */
export interface SectionBrand { name: string; domain?: string | null }

interface AIVisibilityStore {
  /** The workspace these filters were set in. */
  workspaceId: string | null
  /** A DateRangePicker value: '7d', '14d', 'thisMonth', 'custom', ... */
  dateRange: string
  /** The picker's concrete range. Presets pass one too, so hooks read the same days the picker shows. */
  customDateRange?: DateRange
  /** 'all' or a comma list of topic ids. */
  topic: string
  /** 'all' or a comma list of platforms. */
  platform: string
  /** The brand whose view is shown when simulating a competitor; null is the own brand. */
  simulated: SectionBrand | null
  /** Brand names ticked for comparison; null until the reader ticks one (the own brand alone). */
  compare: string[] | null

  resetFor: (workspaceId: string) => void
  setDate: (value: string, custom?: DateRange) => void
  setTopic: (topic: string) => void
  setPlatform: (platform: string) => void
  setSimulated: (brand: SectionBrand | null) => void
  setCompare: (names: string[]) => void
}

const DEFAULT_DATE_RANGE = '14d'

export const useAIVisibilityStore = create<AIVisibilityStore>((set) => ({
  workspaceId: null,
  dateRange: DEFAULT_DATE_RANGE,
  customDateRange: undefined,
  topic: 'all',
  platform: 'all',
  simulated: null,
  compare: null,

  resetFor: (workspaceId) => set({
    workspaceId, dateRange: DEFAULT_DATE_RANGE, customDateRange: undefined, topic: 'all', platform: 'all', simulated: null, compare: null,
  }),
  // A preset keeps the range the picker computed for it; an undefined range keeps the stored one.
  setDate: (dateRange, custom) => set((s) => ({ dateRange, customDateRange: custom ?? s.customDateRange })),
  setTopic: (topic) => set({ topic }),
  setPlatform: (platform) => set({ platform }),
  setSimulated: (simulated) => set({ simulated }),
  setCompare: (compare) => set({ compare }),
}))
