'use client'

import * as React from 'react'

import { type IconComponent } from '@/components/icons'
import { cn } from '@/lib/utils'

import { ART, type ArtKey } from './art'
import { HELP_ARTICLES, type HelpArticleKey, helpUrl } from './help'
import { EmptyIllustration } from './illustration'
import { HelpFooter } from './help-footer'

/*
 * Every "there is nothing here" moment in the app, in one component. Spec §6.15.
 *
 * The five are five different pieces of news, and they are not interchangeable:
 *
 *   feature   a whole surface nobody has used yet. The grid illustration, a heading, a line or two,
 *             the action that starts it, and one or two help articles at the foot.
 *   section   a widget or card on an otherwise full page. Compact, one line, no docs: the page
 *             around it already explains itself.
 *   table     no rows. The smallest of them, and the only one that has to say WHICH kind of empty
 *             it is, because "you have not added any keywords" and "nothing matches lighthouse"
 *             need opposite next steps. Pass `filtered` and the words and the action both change.
 *   waiting   set up, running, first data not here yet. It says what is happening and roughly when
 *             to look again, and the glyph breathes so it reads as underway rather than broken.
 *             Never an error: a failed run is an error state, not this.
 *   blocked   something has to be connected, bought or granted first. It names the missing thing
 *             and gives the one action that fixes it.
 *
 * Copy rules: sentence case, specific, no marketing, and never blame the reader. A title states the
 * situation ("No pages tracked yet"), the description says what fills it, the button does it.
 *
 * `docs` belongs to the three page-level variants, where the reader may not yet know what the
 * feature is or what connecting a source buys them. A section or a table never takes one: the page
 * around it has already said everything, and a help link there is noise in a small box.
 */

type EmptyStateVariant = 'feature' | 'section' | 'table' | 'waiting' | 'blocked'

export interface EmptyStateProps {
  variant?: EmptyStateVariant
  /** The subject of the surface, as the Heroicon it already uses. Becomes a drawing: see art.tsx. */
  icon?: IconComponent
  /** A named drawing, where the surface's icon is not the subject of the empty state. */
  art?: ArtKey
  /** A provider or platform logo instead of the drawing, where the logo says it better. */
  logo?: string
  /** Several logos: the sources this surface is waiting on. */
  logos?: string[]
  title: string
  description?: React.ReactNode
  /** The primary action. A Button, wired to the thing the surface exists to do. */
  action?: React.ReactNode
  /** An optional quieter second action beside it. */
  secondaryAction?: React.ReactNode
  /** Page-level variants only: one or two help articles, by key. Links live in ./help. */
  docs?: HelpArticleKey[]
  /**
   * How much room the state takes.
   *
   * `page` / `fill` (the defaults for the page-level variants and for `section`) take the whole
   * surface they are handed. `fit` shrinks to the words, for a state in a slot rather than on a
   * surface: a popover's result list, a drawer sub-table, an expanded table row, the strip beside
   * a score ring. Those slots are a couple of lines tall when they are full, and a widget-sized
   * block in one of them is the empty state shouting over the page.
   */
  height?: 'page' | 'fill' | 'fit'
  /**
   * `table` only: a search or filter is hiding the rows, rather than there being none. Changes the
   * words, and swaps the action for Clear filters when `onClearFilters` is given.
   */
  filtered?: boolean
  onClearFilters?: () => void
  className?: string
}

export function EmptyState(props: EmptyStateProps) {
  const { variant = 'feature' } = props
  if (variant === 'table') return <TableEmpty {...props} />
  if (variant === 'section') return <SectionEmpty {...props} />
  return <PageEmpty {...props} />
}

// feature / waiting / blocked

/*
 * The three page-level states share one layout. They differ only in what the glyph does (waiting
 * breathes) and whether there are docs at the foot, so they are one block of markup rather than
 * three that drift apart.
 *
 * The block takes the whole surface it is handed and splits it in two: the message grows to fill
 * whatever is left and centres itself inside that, and Learn more sits on the floor. So the message
 * is on the eye line on a laptop and on a 32-inch monitor alike, and the help never floats in the
 * middle of the page with emptiness under it.
 *
 * The height comes from three rules, in the order they win. `h-full` fills a parent that has a
 * height of its own; `flex-1` fills a flex column; and under both, a floor measured from the
 * viewport rather than from the parent. The floor is what carries most pages, because a page
 * whose content is a stack of cards has no height to hand down — every ancestor is as tall as
 * whatever is inside it, which when the page is empty is this. Asking each page to arrange that
 * is asking two hundred pages to remember; measuring the window is a sum this component can do
 * on its own. The subtraction is the app header, the page's tab bar and the page's top padding.
 */
function PageEmpty({
  variant = 'feature', icon, art, logo, logos, title, description, action, secondaryAction, docs,
  height = 'page', className,
}: EmptyStateProps) {
  const links = (docs ?? []).slice(0, 2)
  const fit = height === 'fit'
  return (
    <div
      className={cn(
        'flex flex-col px-gutter',
        fit ? 'py-12' : 'h-full min-h-[calc(100svh-12rem)] flex-1 py-10',
        className,
      )}
    >
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <EmptyIllustration icon={icon} art={art} logo={logo} logos={logos} pulse={variant === 'waiting'} />
        <h2 className="heading-surface mt-4 max-w-md">{title}</h2>
        {description && <p className="mt-2 max-w-sm text-sm text-foreground-secondary">{description}</p>}
        {(action || secondaryAction) && (
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            {action}
            {secondaryAction}
          </div>
        )}
      </div>
      {links.length > 0 && <HelpFooter links={links} className={fit ? 'mt-10' : 'mt-12'} />}
    </div>
  )
}

// section / card

/*
 * Inside a card or a section of a page. Small drawing, one line, an optional small action.
 *
 * One line, and no second line under it. A widget is already labelled: it has a title above it and
 * often a line of explanation under that, and a description inside it repeats what the card has
 * just said in smaller type. The state has a sentence to spend and it spends it on the title.
 * (The page-level variants keep their description: there is no card around those to do the work.)
 *
 * No docs either: whatever the reader needed to know, the page around this already said.
 *
 * It fills its card rather than sitting at its natural height. A row of cards is laid out to a
 * common height by the grid, and an empty state that shrinks to its text leaves its card with a
 * pool of dead space under it while the card beside it is full; filling means an empty widget and
 * a full one are the same object with different contents. The min-height is the floor for a card
 * that has no height of its own, and it is the one number for the whole app, so two empty widgets
 * side by side are never two different sizes.
 */
function SectionEmpty({ icon, art, logo, logos, title, action, height = 'fill', className }: EmptyStateProps) {
  const fit = height === 'fit'
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-3 px-4 text-center',
        fit ? 'py-6' : 'h-full min-h-56 flex-1 py-8',
        className,
      )}
    >
      {/* Always a mark. A widget that says only "No data" reads as a panel that failed to load. */}
      <EmptyIllustration
        icon={icon}
        art={art ?? (icon || logo || logos?.length ? undefined : 'document')}
        logo={logo}
        logos={logos}
        size="sm"
      />
      <p className="text-sm text-foreground">{title}</p>
      {action}
    </div>
  )
}

// table

/*
 * A table with no rows, inside the table's own frame. No illustration: the header row above it is
 * already telling the reader what this is.
 *
 * `filtered` is the whole point of it. A table that says "No keywords yet. Add a keyword" while a
 * search box holds "lighthouse" is lying, and the button it offers is the wrong one.
 */
function TableEmpty({ title, description, action, filtered, onClearFilters, className }: EmptyStateProps) {
  return (
    <div className={cn('flex min-h-48 flex-col items-center justify-center gap-2 px-4 py-10 text-center', className)}>
      <p className="text-sm text-foreground">{filtered ? 'No matches' : title}</p>
      {(filtered ? true : Boolean(description)) && (
        <p className="max-w-xs text-xs text-foreground-secondary">
          {filtered ? 'Nothing here matches the current search and filters.' : description}
        </p>
      )}
      {filtered ? (
        onClearFilters && (
          <button
            type="button"
            onClick={onClearFilters}
            className="mt-1 text-xs text-interactive underline decoration-border-emphasis underline-offset-2 hover:decoration-current"
          >
            Clear filters
          </button>
        )
      ) : (
        action && <div className="mt-1">{action}</div>
      )}
    </div>
  )
}

export { FeatureLock } from './feature-lock'
export { PreviewBackdrop } from './preview-backdrop'
export { SetupCard } from './setup-card'
export { sampleSeries, sampleShares } from './sample-data'
export { type HelpArticleKey } from './help'
