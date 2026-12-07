'use client'

import * as React from 'react'
import Link from 'next/link'
import { infoTip } from '@/components/ui/info-tip'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

/*
 * A headline number: the label row, the value, and its change.
 *
 *   <StatGroup columns={4}>
 *     <Stat label="Clicks" info="…" value="1,204" delta={<Delta value={12} suffix="%" />} />
 *   </StatGroup>
 *
 * `leading` sits before the label (a SeriesToggle, a platform logo), `trailing` after its (i) (a
 * menu). `onSelect` makes the whole tile the control (a tile that toggles its chart series);
 * `selected` fills it. `href` makes the tile a link while its (i) stays clickable on its own. A
 * null value reads as a dash: a source nobody connected has no number, which is not zero.
 */
export function Stat({
  label, info, value, delta, description, leading, trailing, loading, selected, onSelect, href, children, className,
}: {
  /** Text, or a control such as a metric picker. */
  label: React.ReactNode
  /** The (i) body, or an <InfoTip> with a formula or a note. */
  info?: React.ReactNode
  /** Already formatted. Undefined renders no value row (the tile draws its own in `children`). */
  value?: React.ReactNode
  /** Beside the value: a Delta, or a call to action where there is no value. */
  delta?: React.ReactNode
  /** One quiet line under the value. */
  description?: React.ReactNode
  leading?: React.ReactNode
  trailing?: React.ReactNode
  loading?: boolean
  selected?: boolean
  onSelect?: () => void
  href?: string
  children?: React.ReactNode
  className?: string
}) {
  const labelText = typeof label === 'string' ? label : undefined
  const tip = infoTip(info, labelText)
  return (
    <div
      role={onSelect ? 'button' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      aria-pressed={onSelect && selected !== undefined ? selected : undefined}
      onClick={onSelect}
      onKeyDown={onSelect ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect() } } : undefined}
      className={cn(
        'group relative flex min-w-0 flex-col p-4 text-left',
        (onSelect || href) && 'cursor-pointer transition-colors hover:bg-hover',
        // Chosen: a light fill and the tab's 2px black rule along the bottom, so a stat that switches
        // the view reads as the tab it is.
        selected && 'bg-active after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-foreground',
        className,
      )}
    >
      <div className="mb-2 flex min-w-0 items-center gap-2">
        {leading}
        {href ? (
          // The anchor's overlay covers the tile, so the whole cell navigates; the (i) sits above it.
          <Link href={href} className="min-w-0 truncate text-sm font-ui text-foreground-secondary after:absolute after:inset-0 after:content-['']">
            {label}
          </Link>
        ) : typeof label === 'string' ? (
          <span className="min-w-0 truncate text-sm font-ui text-foreground-secondary">{label}</span>
        ) : label}
        {tip && (href ? <span className="relative z-10 inline-flex">{tip}</span> : tip)}
        {trailing}
      </div>
      {loading ? (
        <Skeleton className="h-8 w-20" />
      ) : value !== undefined && (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          {value === null
            ? <span className="text-2xl text-muted-foreground">&ndash;</span>
            : <span className="text-2xl tabular-nums text-foreground">{value}</span>}
          {delta}
        </div>
      )}
      {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      {children}
    </div>
  )
}

const COLUMNS = {
  2: 'grid-cols-2',
  3: 'grid-cols-2 md:grid-cols-3',
  4: 'grid-cols-2 lg:grid-cols-4',
  5: 'grid-cols-2 md:grid-cols-3 lg:grid-cols-5',
  6: 'grid-cols-2 md:grid-cols-3 xl:grid-cols-6',
} as const

/*
 * Stats in one row.
 *
 *   ruled  (default) hairlines between the cells, drawn between them only, at any column count and
 *          with a short last row. For a strip INSIDE a card, where the rules continue the card's
 *          own edge and tie the row to it.
 *   plain  no rules at all, the cells held together by alignment and a common baseline. For a strip
 *          standing on the page under its own section heading, where a grid of hairlines with no
 *          card around it is a table that lost its table: four levels of line (card, header rule,
 *          cell grid, row divider) is what makes a dashboard look busy before a single number has
 *          been read.
 *
 * `divided` adds a rule under the group, for a strip that sits over a chart in the same card.
 */
export function StatGroup({
  columns = 4, variant = 'ruled', divided, className, children,
}: {
  columns?: keyof typeof COLUMNS
  variant?: 'ruled' | 'plain'
  divided?: boolean
  className?: string
  children: React.ReactNode
}) {
  const ruled = variant === 'ruled'
  return (
    <div className={cn('overflow-hidden', divided && 'border-b border-border')}>
      <div
        className={cn(
          'grid',
          ruled
            ? '-mt-px -ml-px [&>*]:border-t [&>*]:border-l [&>*]:border-border'
            // A gap, so two adjacent cells' hover fills never touch and read as one block.
            : 'gap-1',
          COLUMNS[columns],
          className,
        )}
      >
        {children}
      </div>
    </div>
  )
}
