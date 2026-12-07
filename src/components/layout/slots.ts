import { createSlot } from '@/lib/edition/slots'

/** Mounted once at the root of every page, signed in or not (Orchly Cloud's own scripts). */
export const rootServicesSlot = createSlot()

/** Beside the routed content in the workspace shell (the assistant drawer). */
export const shellPanelSlot = createSlot()

/** The right end of the page header (the assistant button). */
export const headerActionsSlot = createSlot()

/** Help buttons in the page header for a path, e.g. "How it works" on an agent board. */
export const headerHelpSlot = createSlot<{ path: string }>()

export interface SidebarModeProps {
  modeId: string
  slug: string
  workspaceId?: string
  onNavigate?: () => void
}

/** First row of a sidebar mode's menu (the assistant, in the Agent mode). */
export const sidebarNavLeadingSlot = createSlot<SidebarModeProps>()

/** Below a sidebar mode's menu (the agent roster and recent conversations). */
export const sidebarModeSlot = createSlot<SidebarModeProps>()

/** The sidebar footer's usage meter: a full row, or a compact icon in the collapsed rail. */
export const sidebarUsageSlot = createSlot<{ variant: 'panel' | 'rail' }>()

/** Extra items in the account menu (billing, the admin dashboard). */
export const accountMenuSlot = createSlot<{ goToSettings: (tab: string) => void }>()
