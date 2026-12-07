'use client'
import { ArrowTopRightOnSquareIcon, ArrowsPointingOutIcon } from '@heroicons/react/24/outline'

/* Cell parts for DataTable (or any table). Interactive ones stop propagation so they never trigger a row click. */
import * as React from 'react'

import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Open / expand, revealed on row hover in the FIRST column.
 *
 * `group-hover/row`, not plain `group-hover`: DataTable names its row group `group/row`, and an
 * unnamed variant never fires inside it.
 *
 * The affordance a table of rows-that-open needs. Without it the only hint that a row opens
 * anything is that the cursor changes, which people find by accident or not at all, and the whole
 * row being clickable then fights with the link inside the cell. So the row keeps its click and
 * the cell grows an explicit button that says what it does.
 *
 * `href` is optional because not every row is a URL: a Site Health finding is a defect across many
 * pages and has nowhere to open.
 */
export function RowHoverActions({
  href, onExpand, expandLabel = 'Expand', openLabel = 'Open page',
}: {
  href?: string
  onExpand: () => void
  expandLabel?: string
  openLabel?: string
}) {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-0.5 pl-2 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100">
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          title={openLabel}
          aria-label={openLabel}
          className={buttonVariants({ variant: 'ghost', size: 'icon-xs' })}
        >
          <ArrowTopRightOnSquareIcon />
        </a>
      )}
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onExpand() }}
        title={expandLabel}
        className={buttonVariants({ variant: 'secondary', size: 'xs' })}
      >
        <ArrowsPointingOutIcon />
        {expandLabel}
      </button>
    </span>
  )
}

/**
 * The first column of a table whose rows open something: the thing's name, truncated, with the
 * hover actions at the end.
 *
 * One cell rather than each table rebuilding it, so the name, the mark beside it, the second line
 * under it and the two hover controls line up the same way everywhere. `href` links the name out to
 * the live thing; `onExpand` opens what we know about it.
 */
export function NameCell({
  label, secondary, leading, href, onExpand, openLabel, expandLabel, title,
}: {
  label: React.ReactNode
  /** A quieter line above the name (a brand, a folder). */
  secondary?: React.ReactNode
  /** A favicon, product image or icon before the name. */
  leading?: React.ReactNode
  /** The live URL, opened by the hover link and by clicking the name. */
  href?: string
  onExpand?: () => void
  openLabel?: string
  expandLabel?: string
  title?: string
}) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {leading}
      <span className="flex min-w-0 flex-col">
        {secondary != null && <span className="truncate text-xs text-muted-foreground">{secondary}</span>}
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="min-w-0 truncate hover:underline"
            title={title ?? (typeof label === 'string' ? label : undefined)}
          >
            {label}
          </a>
        ) : (
          <span className="min-w-0 truncate" title={title ?? (typeof label === 'string' ? label : undefined)}>{label}</span>
        )}
      </span>
      {onExpand && <RowHoverActions href={href} onExpand={onExpand} openLabel={openLabel} expandLabel={expandLabel} />}
    </span>
  )
}

/**
 * A boolean or a status, as a coloured dot beside plain text.
 *
 * Replaces a tag. A tag is a coloured pill with the word inside it, and a column of them turns a
 * table into a wall of colour competing with the numbers next to it. The dot carries the state and
 * the word stays black, which reads at a glance and stops "Yes" looking like a warning.
 */
export function StatusDot({ tone, children }: { tone: 'green' | 'red' | 'amber' | 'gray'; children: React.ReactNode }) {
  const fill = tone === 'green' ? 'tone-green bg-tone-solid'
    : tone === 'red' ? 'tone-red bg-tone-solid'
    : tone === 'amber' ? 'tone-amber bg-tone-solid'
    : 'tone-gray bg-tone-solid'
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-foreground">
      <span className={cn('size-2 shrink-0 rounded-full', fill)} />
      {children}
    </span>
  )
}
