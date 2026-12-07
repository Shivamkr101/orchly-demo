import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/**
 * The side panel beside the routed content (the assistant drawer, when the paid assistant is present):
 * whether it is open and how wide, so the layout can make room for it. Global so it stays put across
 * pages, and persisted so a reload keeps it.
 */
/** Drawer width bounds in px. The floor keeps the compact composer's controls on one row. */
export const PANEL_MIN_WIDTH = 380
export const PANEL_MAX_WIDTH = 960
/*
 * Wide enough for the agent's answers rather than only for its questions.
 *
 * 440 fitted the composer and nothing else: a table came out as two columns of wrapped words, a
 * chart had no room for its labels, and a paragraph broke every four or five words, which is the
 * width at which reading turns into scanning. This is the narrowest the drawer can be and still
 * show the things the agent actually produces. It is a starting point, not a cap: the left edge
 * drags, and whatever you drag it to is remembered.
 */
const PANEL_DEFAULT_WIDTH = 560

interface SidePanelStore {
  open: boolean
  /** Drawer width in px, set by dragging its left edge. Persisted, like `open`. */
  width: number
  setOpen: (open: boolean) => void
  toggle: () => void
  setWidth: (width: number) => void
}

export const useSidePanelStore = create<SidePanelStore>()(
  persist(
    (set) => ({
      open: false,
      width: PANEL_DEFAULT_WIDTH,
      setOpen: (open) => set({ open }),
      toggle: () => set((s) => ({ open: !s.open })),
      setWidth: (width) => set({ width: Math.round(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, width))) }),
    }),
    {
      name: 'orchly:assistant-panel',
      /*
       * The width is persisted, so raising the default alone would have reached nobody who had
       * ever opened the drawer. Version 1 lifts a remembered width up to the new default, once.
       * Anyone who had deliberately made it WIDER keeps their width, and from here on the left
       * edge is the only thing that changes it.
       */
      version: 1,
      migrate: (state: unknown, from: number) => {
        const s = (state ?? {}) as Partial<SidePanelStore>
        if (from < 1) return { ...s, width: Math.max(s.width ?? 0, PANEL_DEFAULT_WIDTH) }
        return s
      },
    },
  ),
)

/**
 * Hydration-safe read of `open`, for the shell and the header button alike.
 *
 * Persisted stores rehydrate on the client only, so the server renders the panel closed and the
 * first client render must agree with it. Reading `open` before mount would open the panel in the
 * hydration pass and trip a mismatch; this holds it shut until the client owns the tree.
 */
export function useSidePanelOpen(): boolean {
  const open = useSidePanelStore((s) => s.open)
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  return mounted && open
}
