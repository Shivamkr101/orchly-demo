import { createSlot } from '@/lib/edition/slots'
import type { HomeSummary } from './use-home-summary'

/** The top of Home (the assistant's ask box). */
export const homeHeroSlot = createSlot()

/** Cards below the stats strip (approvals, the review queue, agent status). */
export const homeCardsSlot = createSlot<{ workspaceSlug: string | null; summary: HomeSummary | null }>()
