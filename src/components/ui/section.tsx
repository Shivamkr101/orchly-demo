import * as React from 'react'

import { type IconComponent } from '@/components/icons'
import { cn } from '@/lib/utils'
import { infoTip } from '@/components/ui/info-tip'

/*
 * The one section header in the app: every titled group (a page section, a settings group, a form
 * group, a drawer section) renders this, so titles, descriptions and actions line up everywhere.
 *
 *   icon         a neutral glyph (component) or a logo/avatar (element) before the title
 *   title        heading-section
 *   description  one quiet line under the title; longer reasoning goes in `info`
 *   info         the (i) beside the title: a string or an <InfoTip>
 *   badge        beside the title: a count, a status
 *   actions      controls on the right
 *
 * Section, FormSection and SettingsSection wrap it with their own spacing; nothing else draws a
 * section title by hand.
 *
 *   <Section icon={KeyIcon} title="Connection key" description="Rotate if it leaked." actions={…}>…</Section>
 */
export interface SectionHeaderProps {
  icon?: IconComponent | React.ReactElement
  title: React.ReactNode
  description?: React.ReactNode
  info?: React.ReactNode
  badge?: React.ReactNode
  actions?: React.ReactNode
  /** The heading level for the document outline; the look never changes. */
  as?: 'h2' | 'h3'
  className?: string
}

export function SectionHeader({
  icon: Icon, title, description, info, badge, actions, as: Heading = 'h3', className,
}: SectionHeaderProps) {
  return (
    <div className={cn('flex items-start justify-between gap-4', className)}>
      <div className="flex min-w-0 items-start gap-3">
        {Icon && (React.isValidElement(Icon)
          ? <div className="flex size-8 shrink-0 items-center justify-center [&_svg]:size-6">{Icon}</div>
          : <Icon className="mt-0.5 size-4.5 shrink-0 text-muted-foreground" />)}
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <Heading className="min-w-0 heading-section">{title}</Heading>
            {infoTip(info)}
            {badge}
          </div>
          {description && <div className="text-sm text-foreground-secondary">{description}</div>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Section({ children, className, ...header }: SectionHeaderProps & { children: React.ReactNode }) {
  return (
    <section className={cn('flex flex-col gap-3', className)}>
      <SectionHeader {...header} />
      {children}
    </section>
  )
}
