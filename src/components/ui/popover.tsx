'use client'

import * as React from 'react'
import * as PopoverPrimitive from '@radix-ui/react-popover'

import { cn } from '@/lib/utils'
import { menuSurface } from '@/components/ui/menu-styles'

/* A floating panel anchored to a trigger. Same surface as menus; no padding, so content decides. */
const Popover = PopoverPrimitive.Root
const PopoverTrigger = PopoverPrimitive.Trigger
const PopoverAnchor = PopoverPrimitive.Anchor

/* padding: md (16px) for forms and content, menu (4px) for lists of rows, none for full-bleed content. */
const PADDING = { md: 'p-4', menu: 'p-1', none: 'p-0' } as const

const PopoverContent = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content> & { padding?: keyof typeof PADDING }
>(({ className, align = 'center', sideOffset = 6, padding = 'md', ...props }, ref) => (
  <PopoverPrimitive.Portal>
    <PopoverPrimitive.Content
      ref={ref}
      align={align}
      sideOffset={sideOffset}
      className={cn(menuSurface(), 'w-72 min-w-0 outline-none', PADDING[padding], className)}
      {...props}
    />
  </PopoverPrimitive.Portal>
))
PopoverContent.displayName = PopoverPrimitive.Content.displayName

export { Popover, PopoverTrigger, PopoverAnchor, PopoverContent }
