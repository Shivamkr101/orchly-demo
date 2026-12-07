'use client'

import React, { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef, ReactNode } from 'react'

interface LayoutState {
  activeTab: string
  noTopPadding: boolean
  /**
   * Last breadcrumb segment, when the page alone knows it.
   *
   * Every other crumb is derived from the path, because the path contains the label ("/organic/
   * indexing" -> "Indexing"). A table's URL carries its id, not its name, so the header cannot
   * work the leaf out and the page has to say it.
   *
   * State rather than a ref, unlike the other page-supplied values: the name arrives after a fetch,
   * so it has to re-render the header when it lands rather than only on mount.
   */
  breadcrumbLeaf?: string
  /** Incremented on page mount to force layout re-render (picks up new refs) */
  _pageKey: number
}

/** Values that are ReactNode or callbacks — stored in a ref, not state, to avoid re-render loops */
interface LayoutRefs {
  secondHeader?: ReactNode
}

export type LayoutConfig = Omit<LayoutState, '_pageKey'> & LayoutRefs

interface LayoutContextType {
  layoutState: LayoutState
  layoutRefs: React.MutableRefObject<LayoutRefs>
  setLayoutState: (updates: Partial<LayoutState>) => void
}

const defaultLayoutState: LayoutState = {
  activeTab: 'home',
  noTopPadding: false,
  _pageKey: 0,
}

const LayoutContext = createContext<LayoutContextType | undefined>(undefined)

export function useLayoutContext() {
  const context = useContext(LayoutContext)
  if (!context) {
    throw new Error('useLayoutContext must be used within a LayoutProvider')
  }
  return context
}

// Module-level monotonic counter: each page mount claims the next value. Only mount-to-mount
// uniqueness matters (a fresh key tells the shell a new page's refs are in place), so a counter
// does the job without Date.now()'s always-different value forcing a shell re-render on every
// effect fire.
let nextPageKey = 1

/**
 * Hook for pages to declare their layout configuration.
 * Primitive values (activeTab, noTopPadding) go through state.
 * ReactNode/callback values go through a ref (no re-render loops).
 * A _pageKey bump ensures the layout re-renders to pick up new refs.
 */
export function usePageLayout(config: Partial<LayoutConfig>) {
  const { setLayoutState, layoutRefs } = useLayoutContext()

  // One key per mount, allocated in a lazy initializer so it never changes across re-renders
  // of the same page instance.
  const [pageKey] = useState(() => nextPageKey++)

  // Write refs after every render, not during render (render-phase ref writes are unsafe under
  // concurrent rendering). This is safe for first paint: the only reader is the workspace shell,
  // an ANCESTOR that renders before this page in any given pass, so it never saw a same-pass
  // render-phase write anyway. It picks the refs up when the setLayoutState effect below
  // re-renders it, and this effect is declared first, so the refs are always written by then.
  useEffect(() => {
    layoutRefs.current = { secondHeader: config.secondHeader }
  })

  // On mount + when activeTab/noTopPadding/breadcrumbLeaf change: set primitives + the page key.
  // The per-mount key ensures a re-render even when activeTab is the same
  // (e.g. navigating between AI Visibility tabs, or same-config navigations).
  useEffect(() => {
    setLayoutState({
      activeTab: config.activeTab || 'home',
      noTopPadding: config.noTopPadding || false,
      breadcrumbLeaf: config.breadcrumbLeaf,
      _pageKey: pageKey,
    })
    // Cleanup: DON'T clear refs, the next page will overwrite them.
     
  }, [config.activeTab, config.noTopPadding, config.breadcrumbLeaf, setLayoutState, pageKey])
}

export function LayoutProvider({ children }: { children: ReactNode }) {
  const [layoutState, _setLayoutState] = useState<LayoutState>(defaultLayoutState)
  const layoutRefs = useRef<LayoutRefs>({})

  const setLayoutState = useCallback((updates: Partial<LayoutState>) => {
    _setLayoutState(prev => ({ ...prev, ...updates }))
  }, [])

  // Memoized so consumers only re-render when layoutState actually changes.
  // layoutRefs is a ref and setLayoutState is a stable useCallback.
  const value = useMemo(
    () => ({ layoutState, layoutRefs, setLayoutState }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layoutState]
  )

  return (
    <LayoutContext.Provider value={value}>
      {children}
    </LayoutContext.Provider>
  )
}
