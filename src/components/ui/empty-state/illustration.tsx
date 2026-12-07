'use client'

import * as React from 'react'

import { type IconComponent } from '@/components/icons'
import { cn } from '@/lib/utils'

import { ART, type ArtKey, artForIcon } from './art'

/*
 * The mark at the top of an empty state: a hairline grid that fades out at its edges, with the
 * surface's own drawing resting on it.
 *
 * One drawing for the whole app. A surface supplies the subject — the Heroicon it already uses, a
 * named drawing, or the logo of the thing it is waiting on — and nothing else, so Shopping, Site
 * Health and a disconnected integration all read as the same moment in the same product.
 *
 * The drawing sits directly on the grid with nothing behind it, because it is a picture and a card
 * around a picture is a second frame. Logos are the exception: a supplied PNG needs an opaque tile
 * to sit on or it reads as debris on the grid.
 *
 * `pulse` breathes a ring out of the mark, for a surface that is set up and waiting on its first
 * data. It stops under prefers-reduced-motion.
 */

export interface EmptyIllustrationProps {
  icon?: IconComponent
  /** A named drawing, where the surface's icon is not the subject of the empty state. */
  art?: ArtKey
  /** A provider or platform logo in the centre instead of a drawing. */
  logo?: string
  /** Several logos, shown as a row of tiles: the sources this surface is waiting on. */
  logos?: string[]
  size?: 'sm' | 'md'
  pulse?: boolean
  className?: string
}

export function EmptyIllustration({
  icon: Icon, art: artKey, logo, logos, size = 'md', pulse, className,
}: EmptyIllustrationProps) {
  const id = React.useId().replace(/:/g, '')
  const set = (logos ?? []).slice(0, 4)
  const key = artKey ?? artForIcon(Icon)
  const Art = key ? ART[key] : undefined
  if (!Art && !Icon && !logo && !set.length) return null

  const small = size === 'sm'
  /*
   * Grid squares scale with the mark so the drawing always covers a couple of cells: at one fixed
   * cell size the small mark sits inside a single square and the grid stops reading as a backdrop.
   */
  const cell = small ? 22 : 34

  return (
    <div
      aria-hidden
      className={cn('relative flex items-center justify-center', small ? 'h-20 w-48' : 'h-36 w-80', className)}
    >
      <svg className="absolute inset-0 size-full text-border mask-[radial-gradient(ellipse_at_center,black_0%,transparent_72%)]">
        <defs>
          <pattern id={`grid-${id}`} width={cell} height={cell} patternUnits="userSpaceOnUse" x="50%" y="50%">
            <path d={`M${cell} 0H0V${cell}`} fill="none" stroke="currentColor" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#grid-${id})`} />
      </svg>

      {pulse && (
        <>
          <span className={cn('absolute rounded-full border border-border-emphasis animate-empty-pulse', small ? 'size-10' : 'size-14')} />
          <span
            className={cn('absolute rounded-full border border-border-emphasis animate-empty-pulse', small ? 'size-10' : 'size-14')}
            style={{ animationDelay: '1.5s' }}
          />
        </>
      )}

      {set.length ? (
        <div className="relative flex items-center">
          {set.map((src, i) => (
            <span
              key={`${src}-${i}`}
              className={cn(
                'flex items-center justify-center rounded-xl bg-background shadow-control',
                small ? 'size-8 -ml-1.5 first:ml-0' : 'size-11 -ml-2 first:ml-0',
                i === Math.floor(set.length / 2) && 'z-10',
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" className={cn('object-contain', small ? 'size-4' : 'size-6')} />
            </span>
          ))}
        </div>
      ) : logo ? (
        <span
          className={cn(
            'relative flex items-center justify-center rounded-2xl bg-background shadow-control',
            small ? 'size-10' : 'size-14',
          )}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logo} alt="" className={cn('object-contain', small ? 'size-5' : 'size-7')} />
        </span>
      ) : Art ? (
        <Art
          weight={small ? 2 : 1.5}
          className={cn('relative text-foreground-secondary', small ? 'size-11' : 'size-18')}
        />
      ) : Icon ? (
        /* No drawing for this icon yet: the icon itself, large and thin. See ART_FOR_ICON. */
        <Icon
          className={cn('relative text-foreground-secondary', small ? 'size-8' : 'size-12')}
          strokeWidth={1}
        />
      ) : null}
    </div>
  )
}
