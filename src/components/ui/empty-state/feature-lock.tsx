'use client'

import * as React from 'react'

import { type IconComponent } from '@/components/icons'
import { Card } from '@/components/ui/card'

import { ART } from './art'
import { HELP_ARTICLES, type HelpArticleKey, helpUrl } from './help'
import { EmptyIllustration } from './illustration'
import { PreviewBackdrop } from './preview-backdrop'

/*
 * A page the current plan does not include. The sixth member of the empty-state family, and the
 * odd one out: the page is not empty, it is withheld.
 *
 * So it is built the other way round from the rest. Instead of replacing the page with a message,
 * it renders the page's own layout behind, filled with sample figures, and floats the same card the
 * `feature` variant uses over the middle of it. The reader sees the shape of what they are missing,
 * which is the whole argument for upgrading, and "there is nothing here" is never implied.
 *
 *   <FeatureLock preview={<AiTrafficPreview />} icon={ChartBarIcon} title="AI Traffic is on Pro"
 *                description="…" note="…" action={<Button …/>} docs={['aiTraffic']} />
 *
 * `preview` is the page's real components with sample data, supplied by the page, never a picture:
 * a locked table looks like a table, a locked dashboard looks like charts and stat cards. The
 * sample numbers come from ./sample-data so they are stable across renders.
 *
 * The faded, inert backdrop is PreviewBackdrop, shared with SetupCard (a feature that is included
 * but not yet configured), so the two "not yet" moments read as one family.
 *
 * This component knows nothing about plans. Entitlements and the upgrade flow are wired in
 * components/billing/FeatureGate, so the lock can be reused for any reason a surface is withheld.
 */

export interface FeatureLockProps {
  /** The page's own layout, rendered with sample data. Inert and de-emphasised. */
  preview: React.ReactNode
  icon?: IconComponent
  title: string
  description?: React.ReactNode
  /** The quiet line under the button: which plans include this, and which one you are on. */
  note?: React.ReactNode
  /** The upgrade button. Wired to the app's existing plan flow by the caller. */
  action?: React.ReactNode
  /** One or two help articles, same registry and same footer as the `feature` empty state. */
  docs?: HelpArticleKey[]
  className?: string
}

export function FeatureLock({ preview, icon, title, description, note, action, docs, className }: FeatureLockProps) {
  const links = (docs ?? []).slice(0, 2)
  return (
    <PreviewBackdrop preview={preview} className={className}>
      <Card variant="raised" padding="md" className="w-full max-w-md">
        <div className="flex flex-col items-center text-center">
          <EmptyIllustration icon={icon} />
          <h2 className="heading-surface mt-5">{title}</h2>
          {description && <p className="mt-2 text-sm text-foreground-secondary">{description}</p>}
          {action && <div className="mt-6">{action}</div>}
          {note && <p className="mt-3 text-xs text-muted-foreground">{note}</p>}
          {links.length > 0 && (
            <div className="mt-6 w-full">
              {links.map((key) => {
                const doc = HELP_ARTICLES[key]
                const Art = ART[doc.art]
                return (
                  <a
                    key={key}
                    href={helpUrl(key)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-foreground-secondary transition-colors hover:bg-hover hover:text-foreground"
                  >
                    <Art weight={2.5} className="size-4 shrink-0" />
                    <span className="truncate">{doc.label}</span>
                  </a>
                )
              })}
            </div>
          )}
        </div>
      </Card>
    </PreviewBackdrop>
  )
}
