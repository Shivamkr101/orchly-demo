'use client'

import * as React from 'react'
import * as AvatarPrimitive from '@radix-ui/react-avatar'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'
import type { BadgeTone } from '@/components/ui/badge'

/*
 * People and workspaces. A photo when there is one; otherwise the initial on a solid tone with
 * the tone's lightest tint as the letter colour (Attio's avatar). Spec §3.
 */
const avatarVariants = cva('relative inline-flex shrink-0 overflow-hidden rounded-full', {
  variants: {
    size: {
      xs: 'size-4 text-2xs',
      sm: 'size-5 text-xs',
      md: 'size-6 text-xs',
      lg: 'size-8 text-sm',
      xl: 'size-10 text-lg',
    },
    shape: { circle: 'rounded-full', square: 'rounded-[30%]' },
  },
  defaultVariants: { size: 'md', shape: 'circle' },
})

const TONES: BadgeTone[] = ['blue', 'green', 'purple', 'orange', 'pink', 'cyan', 'amber', 'red']

/* The tone-* classes are generated because badge.tsx lists every one literally; a dynamic
   `tone-${x}` is only safe for names that appear there. */

/* A stable tone per name, so the same person is always the same colour. */
function toneFor(seed: string): BadgeTone {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0
  return TONES[Math.abs(h) % TONES.length]
}

interface AvatarProps
  extends React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Root>,
    VariantProps<typeof avatarVariants> {
  src?: string | null
  /** Name or initials. The first letter is shown when there is no photo. */
  fallback?: string
  tone?: BadgeTone
  /** What the colour is derived from when no tone is given (a stable id). Defaults to the name. */
  seed?: string
}

const Avatar = React.forwardRef<React.ElementRef<typeof AvatarPrimitive.Root>, AvatarProps>(
  ({ className, src, fallback = '', tone, seed, size, shape, ...props }, ref) => (
    <AvatarPrimitive.Root ref={ref} className={cn(avatarVariants({ size, shape }), className)} {...props}>
      {src && <AvatarPrimitive.Image src={src} className="size-full object-cover" />}
      <AvatarPrimitive.Fallback
        className={cn(
          `tone-${tone ?? toneFor(seed ?? fallback)}`,
          'flex size-full items-center justify-center bg-tone-solid font-medium uppercase text-tone',
        )}
      >
        {fallback.trim().charAt(0)}
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  ),
)
Avatar.displayName = AvatarPrimitive.Root.displayName

export { Avatar }
