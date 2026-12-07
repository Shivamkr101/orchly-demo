import * as React from 'react'

import { cn } from '@/lib/utils'

/*
 * Loading placeholder. Size it with the same classes the real content will have; `shape` matches
 * its outline: text and blocks are rounded, avatars are circles, images fill their frame square.
 */
const SHAPE = { rounded: 'rounded-md', circle: 'rounded-full', square: 'rounded-none' } as const

function Skeleton({
  className,
  shape = 'rounded',
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { shape?: keyof typeof SHAPE }) {
  return <div data-slot="skeleton" className={cn('animate-pulse bg-selected', SHAPE[shape], className)} {...props} />
}

export { Skeleton }
