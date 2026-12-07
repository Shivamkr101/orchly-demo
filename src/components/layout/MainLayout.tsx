'use client'

import React from 'react'
import { AppHeader } from './AppHeader'
import { cn } from '@/lib/utils'
import { useSidePanelStore, useSidePanelOpen } from '@/stores/side-panel-store'

interface MainLayoutProps {
  children: React.ReactNode
  /** A page's own sub-header (tabs, filters), under the app header. */
  secondHeader?: React.ReactNode
  noTopPadding?: boolean
  /** Last breadcrumb segment when only the page knows it (e.g. a table's name). */
  breadcrumbLeaf?: string
  className?: string
}

export function MainLayout({ children, secondHeader, noTopPadding = false, className, breadcrumbLeaf }: MainLayoutProps) {
  /*
   * Room to scroll under the Ask AI drawer.
   *
   * The drawer overlays the page rather than squeezing it, so nothing reflows when it opens; the
   * price is that it covers the rightmost strip of whatever you were reading. A zero-height
   * ::after box one drawer-width wider than the content extends the scrollable area by exactly
   * that much, so the page can be scrolled sideways to see what is under the drawer, while the
   * content itself keeps the width it had. Nothing in the tree changes between open and closed,
   * so the page is not remounted by the toggle.
   */
  const drawerOpen = useSidePanelOpen()
  const drawerWidth = useSidePanelStore((s) => s.width)

  return (
    <div className={cn('flex flex-col flex-1 overflow-hidden', className)}>
      <AppHeader breadcrumbLeaf={breadcrumbLeaf} />

      {/* Secondary Header */}
      {secondHeader}

      {/* Main Content */}
      <main
        style={{ '--drawer-w': drawerOpen ? `calc(${drawerWidth}px + 1rem)` : '0px' } as React.CSSProperties}
        className={cn(
          'flex-1 overflow-auto',
          !noTopPadding && 'px-gutter pt-page-top pb-section',
          drawerOpen && "after:block after:h-0 after:w-[calc(100%+var(--drawer-w))] after:content-['']",
        )}
      >
        {children}
      </main>
    </div>
  )
}
