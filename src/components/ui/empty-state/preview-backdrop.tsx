'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'

/*
 * A page's own layout, faded, with something floated over its middle. The shell shared by the two
 * "not yet" moments that still show the reader what they are about to get:
 *
 *   FeatureLock  the plan does not include the feature (upgrade card)
 *   SetupCard    the plan does, but the feature is not configured (setup card, via SetupGate)
 *
 * `preview` is the page's real components on sample data, never a picture: a table looks like a
 * table, a dashboard like charts and stat cards, so the reader sees the shape of what is coming.
 *
 * The block is a fixed window (one screen for a setup card). The preview is clipped to it, and the
 * card floats over it in an overlay that centres it when it fits and scrolls it whole when it does
 * not. Earlier versions went wrong both ways: taking the height from the preview clipped a setup
 * form taller than a short preview, and a grid let a wide table push the card sideways and a long
 * page push it below the fold. The mask sits on the window, not on the preview, so the fade spans
 * what is on screen however long the page behind is, and fades out across its lower half.
 *
 * The fade is opacity plus a mask, never a blur (the design system has no blur, and a blurred page
 * reads as a rendering fault). The preview is `inert` and `aria-hidden`: no clicks, no focus, no
 * place in the accessibility tree. The floated content is all anyone reaches.
 */
export function PreviewBackdrop({
  preview, children, className, tall,
}: {
  preview?: React.ReactNode
  children: React.ReactNode
  className?: string
  /** A setup card: a full-screen window, since the card is taller than an upgrade card. */
  tall?: boolean
}) {
  return (
    <div
      className={cn(
        // contain: a wide preview (a table) must never widen the page around it.
        'relative isolate overflow-hidden [contain:inline-size]',
        tall ? 'h-[calc(100svh-6rem)] min-h-[36rem]' : 'h-[calc(100svh-9rem)] min-h-[30rem]',
        className,
      )}
    >
      <div
        aria-hidden
        // React 19 takes `inert` as a real boolean; the DOM typings in this repo have not caught up.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {...({ inert: true } as any)}
        className={cn(
          'pointer-events-none absolute inset-0 overflow-hidden select-none pt-3 opacity-50',
          'mask-[linear-gradient(to_bottom,black_0%,black_35%,transparent_90%)]',
        )}
      >
        {preview}
      </div>
      <div className="absolute inset-0 z-10 overflow-y-auto">
        <div className="flex min-h-full items-center justify-center px-gutter py-8">
          {children}
        </div>
      </div>
    </div>
  )
}
