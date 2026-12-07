'use client'
import { XMarkIcon } from '@heroicons/react/24/outline'

import * as React from 'react'
import { createPortal } from 'react-dom'

import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { popoverSurface } from '@/components/ui/menu-styles'

/*
 * The floating bar that appears while rows are selected: what is selected, the actions for it, and
 * a way to clear. Every table uses this one, so bulk actions look the same everywhere.
 *
 * `float="viewport"` (default): fixed to the bottom of the screen and centred over the page's
 * content column (the <main> it sits in, minus the Ask AI drawer), so it shows the moment anything
 * is ticked, wherever the page is scrolled, and never covers the sidebar. It is portalled to <body>
 * so no ancestor's overflow or transform can pin it to the end of a long table.
 *
 * `float="container"`: sticky at the bottom of its own parent, for a bar that belongs to one pane
 * (the inboxes' list column) rather than the page.
 *
 * The track ignores the pointer so the page either side of the bar stays clickable.
 *
 *   <SelectionBar label={`${n} rows selected`} onClear={clear}>
 *     <Button variant="secondary" size="sm">Export</Button>
 *   </SelectionBar>
 */
export function SelectionBar({
  label,
  onClear,
  float = 'viewport',
  children,
}: {
  label: React.ReactNode
  onClear?: () => void
  float?: 'viewport' | 'container'
  /** Actions: size="sm" Buttons. A 1px divider between groups is <SelectionBarDivider />. */
  children: React.ReactNode
}) {
  const bar = (
    <div
      className={cn(
        popoverSurface,
        'pointer-events-auto flex max-w-full items-center gap-2 rounded-xl p-1.5 pl-3 animate-in fade-in-0 slide-in-from-bottom-2',
      )}
    >
      <span className="mr-1 whitespace-nowrap text-sm font-ui text-foreground">{label}</span>
      {children}
      {onClear && (
        <Button variant="ghost" size="icon-sm" onClick={onClear} aria-label="Clear selection">
          <XMarkIcon />
        </Button>
      )}
    </div>
  )

  if (float === 'container') return <ContainerTrack>{bar}</ContainerTrack>
  return <ViewportTrack>{bar}</ViewportTrack>
}

function ContainerTrack({ children }: { children: React.ReactNode }) {
  return <div className="pointer-events-none sticky bottom-0 z-20 flex justify-center px-6 pb-4">{children}</div>
}

/** Where the content column sits on screen, kept current as the sidebar or drawer moves. */
function useContentColumn(anchor: React.RefObject<HTMLElement | null>) {
  const [box, setBox] = React.useState<{ left: number; width: number } | 'dialog' | null>(null)

  React.useLayoutEffect(() => {
    // Inside a dialog the page column is behind the overlay; the bar stays with the dialog instead.
    if (anchor.current?.closest('[role="dialog"]')) return setBox('dialog')
    const main = anchor.current?.closest('main') ?? null
    const measure = () => {
      if (!main) return setBox({ left: 0, width: window.innerWidth })
      const r = main.getBoundingClientRect()
      // The Ask AI drawer overlays the right of <main> without shrinking it; MainLayout exposes its width.
      const drawer = parseFloat(getComputedStyle(main).getPropertyValue('--drawer-w')) || 0
      setBox({ left: r.left, width: Math.max(0, Math.min(r.width, window.innerWidth - r.left) - drawer) })
    }
    measure()
    window.addEventListener('resize', measure)
    const ro = main ? new ResizeObserver(measure) : null
    ro?.observe(main!)
    const mo = main ? new MutationObserver(measure) : null
    mo?.observe(main!, { attributes: true, attributeFilter: ['style'] })
    return () => {
      window.removeEventListener('resize', measure)
      ro?.disconnect()
      mo?.disconnect()
    }
  }, [anchor])

  return box
}

function ViewportTrack({ children }: { children: React.ReactNode }) {
  const anchor = React.useRef<HTMLSpanElement>(null)
  const box = useContentColumn(anchor)

  if (box === 'dialog') return <ContainerTrack>{children}</ContainerTrack>
  return (
    <>
      <span ref={anchor} hidden />
      {box && createPortal(
        <div
          className="pointer-events-none fixed bottom-0 z-40 flex justify-center px-4"
          style={{ left: box.left, width: box.width, paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
        >
          {children}
        </div>,
        document.body,
      )}
    </>
  )
}

export function SelectionBarDivider() {
  return <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />
}
