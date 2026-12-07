'use client'

import * as React from 'react'

import { type IconComponent } from '@/components/icons'
import { cn } from '@/lib/utils'

import { type HelpArticleKey } from './help'
import { HelpFooter } from './help-footer'

/*
 * The card a feature shows until it is set up (the setup half of SetupGate): the feature's icon, one
 * heading, one line, the inputs, and the empty states' "Learn more" help links (the hand-drawn
 * article cards) at the foot. Nothing folded away: a setup that needs explaining gets a help article.
 * The faded page behind the card is the picture of what the feature shows.
 *
 *   <SetupCard icon={ChartBarIcon} title="Connect AI traffic tracking" description="…" docs={['aiTraffic']}>
 *     <MethodPicker variant="tiles" … />
 *   </SetupCard>
 */
export function SetupCard({
  icon: Icon, title, description, children, docs, className,
}: {
  /** The feature's solid Heroicon (24/solid), above the heading, no frame or background. */
  icon?: IconComponent
  title: string
  description?: React.ReactNode
  /** The setup itself: inputs, a picker, a progress view. */
  children: React.ReactNode
  docs?: HelpArticleKey[]
  className?: string
}) {
  const links = (docs ?? []).slice(0, 2)
  return (
    <div className={cn('w-full max-w-lg rounded-2xl bg-background shadow-dialog inset-ring inset-ring-border', className)}>
      <div className="flex flex-col gap-8 p-7 sm:p-10">
        <div className="flex flex-col items-start text-left">
          {Icon && <Icon className="mb-4 size-7 text-foreground" aria-hidden />}
          <h2 className="heading-surface">{title}</h2>
          {description && <p className="mt-2 text-sm text-foreground-secondary">{description}</p>}
        </div>
        <div className="flex flex-col gap-4">{children}</div>
        {links.length > 0 && <HelpFooter links={links} className="max-w-none" single />}
      </div>
    </div>
  )
}
