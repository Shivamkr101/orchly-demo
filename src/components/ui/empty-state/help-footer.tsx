'use client'
import { ArrowUpRightIcon } from '@heroicons/react/24/outline'

import * as React from 'react'

import { cn } from '@/lib/utils'

import { ART } from './art'
import { HELP_ARTICLES, type HelpArticleKey, helpUrl } from './help'

/*
 * Learn more, on the floor of the empty state.
 *
 * One line per article and nothing else. A drawing, the line, and an arrow that appears on hover to
 * say it opens a tab; no rule above it, because the empty space between the message and these is
 * already the separation and a line through it only chops the page in half.
 */
export function HelpFooter({ links, className, single }: {
  links: HelpArticleKey[]
  className?: string
  /** One column even for two links (inside a narrow card). */
  single?: boolean
}) {
  return (
    <div className={cn('mx-auto w-full', links.length > 1 && !single ? 'max-w-3xl' : 'max-w-sm', className)}>
      <p className="text-xs text-muted-foreground">Learn more</p>
      <div className={cn('mt-3 grid gap-2', links.length > 1 && !single && 'sm:grid-cols-2')}>
        {links.map((key) => {
          const doc = HELP_ARTICLES[key]
          const Art = ART[doc.art]
          return (
            <a
              key={key}
              href={helpUrl(key)}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex items-center gap-3 rounded-xl border border-border p-2.5 text-left transition-colors hover:bg-hover"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground-secondary">
                <Art weight={2.25} className="size-6" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm text-foreground">{doc.label}</span>
              <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
            </a>
          )
        })}
      </div>
    </div>
  )
}
