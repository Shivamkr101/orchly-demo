/**
 * Places in the page drawer that paid features fill from ee/client.ts: extra tabs, badges under the
 * title, facts in Overview's "At a glance", and sections at the top of the Content tab. Without them
 * the drawer is Page 360's own: traffic, search, AI answers and the page's text.
 */
import type { ComponentType } from 'react'
import { createRegistry } from '@/lib/edition/registry'
import { createSlot } from '@/lib/edition/slots'
import type { PageDetail } from '@/lib/pages/detail'

/** Page 360 shows everything (`full`); Site Health's own Pages tab shows only the page's audit (`audit`). */
export type PageDrawerView = 'full' | 'audit'

export interface PageDrawerPartProps {
  data: PageDetail
  slug: string
}

export interface PageDrawerTab {
  id: string
  label: string
  icon: ComponentType<{ className?: string }>
  /** Where it sits: Overview is 10, Keywords 20, AI search 30, Content 50. */
  order: number
  /** The views it shows in. A view opens on the first tab it shows. */
  views: readonly PageDrawerView[]
  /** The number beside the label, once the payload is in. */
  count?: (data: PageDetail) => number | undefined
  Content: ComponentType<PageDrawerPartProps>
}

export const pageDrawerTabs = createRegistry<PageDrawerTab>()

/** Beside the date range under the page's title. */
export const pageDrawerBadgesSlot = createSlot<PageDrawerPartProps>()

/** Overview's "At a glance" facts, as `Property` rows. When filled it replaces the word count from the page's text. */
export const pageDrawerGlanceSlot = createSlot<PageDrawerPartProps>()

/** Sections above the page's text on the Content tab. */
export const pageDrawerContentSlot = createSlot<PageDrawerPartProps>()
