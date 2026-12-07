'use client'
import { ArrowPathIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import { useEffect, useState } from 'react'
import Image from 'next/image'

import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

/*
 * Whole-page loading and error states, and the card skeleton. Inline waits use <Spinner />;
 * loading placeholders shaped like the content use <Skeleton />.
 */

/** Full-page wait while auth or a workspace loads. The bar (progress, so blue) eases towards, never reaches, the end. */
export function PageLoader({ message = 'Loading…', className }: { message?: string; className?: string }) {
  const [progress, setProgress] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => {
      setProgress((p) => (p >= 90 ? p + 0.1 : p >= 70 ? p + 0.5 : p >= 40 ? p + 1 : p + 2))
    }, 50)
    return () => clearInterval(timer)
  }, [])

  return (
    <div className={cn('flex min-h-screen flex-col items-center justify-center', className)}>
      <div className="flex flex-col items-center gap-4">
        <Image src="/Orchly-icon.svg" alt="Orchly" width={32} height={32} priority />
        <p className="text-sm text-foreground-secondary">{message}</p>
        <div className="h-0.5 w-32 overflow-hidden rounded-full bg-track">
          <div
            className="h-full rounded-full bg-interactive transition-[width] duration-100 ease-out"
            style={{ width: `${Math.min(progress, 95)}%` }}
          />
        </div>
      </div>
    </div>
  )
}

/** Pairs with PageLoader so a failed load never leaves someone on an endless spinner. */
export function PageError({
  message = 'Something went wrong while loading.',
  onRetry,
  retrying = false,
  className,
}: {
  message?: string
  onRetry?: () => void
  retrying?: boolean
  className?: string
}) {
  return (
    <div className={cn('flex min-h-[60vh] flex-col items-center justify-center gap-4 p-6 text-center', className)}>
      <div className="flex size-10 items-center justify-center rounded-xl bg-muted inset-ring inset-ring-border">
        <ExclamationTriangleIcon className="size-5 text-foreground-secondary" />
      </div>
      <p className="max-w-sm text-sm text-foreground-secondary">{message}</p>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry} disabled={retrying}>
          <ArrowPathIcon className={cn(retrying && 'animate-spin')} />
          {retrying ? 'Retrying…' : 'Try again'}
        </Button>
      )}
    </div>
  )
}

/** Skeleton for a card that is still loading: an optional avatar row, then text lines. */
export function CardLoader({
  lines = 3,
  showAvatar = false,
  className,
}: {
  lines?: number
  showAvatar?: boolean
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-3 p-4', className)}>
      {showAvatar && (
        <div className="flex items-center gap-3">
          <Skeleton className="size-8 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-1/4" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      )}
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} className={cn('h-3.5', i === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  )
}
