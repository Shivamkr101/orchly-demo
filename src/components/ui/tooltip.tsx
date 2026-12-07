'use client'

import * as React from 'react'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'

import { cn } from '@/lib/utils'

/*
 * Tooltip: the inverse surface (near-black, white text), 12/16, radius 8, 8px by 4px inside, wraps
 * at 240px (max-w-60). Secondary text inside uses text-inverse-foreground/70, never a muted token.
 *
 * One TooltipProvider is mounted in app/providers.tsx, so screens only compose
 * <Tooltip><TooltipTrigger/><TooltipContent/></Tooltip>. The content portals out and sits above
 * dialogs and sheets, so a tooltip inside a panel is never clipped or hidden behind it.
 */
const TooltipProvider = ({
  delayDuration = 300,
  skipDelayDuration = 150,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) => (
  <TooltipPrimitive.Provider delayDuration={delayDuration} skipDelayDuration={skipDelayDuration} {...props} />
)

const Tooltip = TooltipPrimitive.Root
const TooltipTrigger = TooltipPrimitive.Trigger

const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 6, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={cn(
        'z-100 max-w-60 rounded-lg bg-inverse px-2 py-1 text-xs text-inverse-foreground',
        'wrap-break-word whitespace-normal',
        'animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
        className,
      )}
      {...props}
    />
  </TooltipPrimitive.Portal>
))
TooltipContent.displayName = TooltipPrimitive.Content.displayName

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
