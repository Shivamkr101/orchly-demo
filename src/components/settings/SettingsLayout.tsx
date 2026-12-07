import * as React from 'react'

import { cn } from '@/lib/utils'
import { SectionHeader } from '@/components/ui/section'
import { PageHeader } from '@/components/ui/page'
import { settingsHeader, type SettingsSectionId } from './nav'

/*
 * The settings page pattern (spec §9), shared by every settings section so they read as one page.
 * The settings shell (shell.tsx) draws the nav and the page body; a section draws its header, from
 * the nav (nav.ts), and its content.
 *
 *   <SettingsView section="workspace">
 *     <SettingsSection title="Details" description="…">
 *       <Card>…</Card>
 *     </SettingsSection>
 *   </SettingsView>
 *
 * SettingsRow is one item in a list: a logo tile, a title over a secondary value, its action on
 * the right, and anything longer (a form, a list) underneath.
 */
export function SettingsView({
  section,
  actions,
  children,
}: {
  section: SettingsSectionId
  /** Page-level actions beside the title, e.g. "Add member". */
  actions?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <>
      <PageHeader {...settingsHeader(section)} actions={actions} />
      <div className="flex flex-col">{children}</div>
    </>
  )
}

export function SettingsRow({
  icon,
  title,
  description,
  action,
  children,
}: {
  /** A logo or avatar to the left of the title, e.g. an integration's mark. */
  icon?: React.ReactNode
  title: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-3 py-3">
      <div className="flex items-center gap-3">
        {icon && (
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-background shadow-card [&_:is(svg,img)]:size-5">
            {icon}
          </span>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="flex min-w-0 items-center gap-2 heading-section">{title}</h2>
          {description && <div className="min-w-0 text-sm text-foreground-secondary">{description}</div>}
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>
      {children}
    </section>
  )
}

/*
 * One field of a settings form inside a Card: the label and one line on the left, the control on
 * the right (under them on narrow screens). Fields are split by hairlines; a CardFooter holds Save.
 *
 *   <Card>
 *     <SettingsField label="Name" htmlFor="name" description="How you appear to your team.">
 *       <Input id="name" … />
 *     </SettingsField>
 *     <CardFooter className="justify-end"><Button>Save</Button></CardFooter>
 *   </Card>
 */
export function SettingsField({
  leading,
  label,
  htmlFor,
  description,
  children,
}: {
  /** A preview before the label: a logo, an avatar. */
  leading?: React.ReactNode
  label: React.ReactNode
  htmlFor?: string
  description?: React.ReactNode
  /** The control. Inputs take a fixed width on wide screens (sm:w-72). */
  children?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-3 border-t border-border p-card first:border-t-0 sm:flex-row sm:items-center sm:gap-4">
      {leading}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={htmlFor} className="text-sm font-medium text-foreground">{label}</label>
        {description && <div className="text-sm text-foreground-secondary">{description}</div>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  )
}

/*
 * A titled group of rows or cards on a settings page: an 18px title, one secondary line, actions on
 * the right. Sections stack with generous space between them; the first sits under the page header.
 *
 *   <SettingsSection title="API keys" description="…" actions={<Button>Create key</Button>}>
 *     <Card>…</Card>
 *   </SettingsSection>
 */
export function SettingsSection({
  id,
  title,
  description,
  actions,
  children,
}: {
  id?: string
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section id={id} className="flex scroll-mt-6 flex-col gap-4 pt-10 first:pt-2">
      <SectionHeader as="h2" title={title} description={description} actions={actions} className="items-center" />
      {children}
    </section>
  )
}

/*
 * Key-value details, one per line: a quiet label on the left, the value on the right (Attio's record
 * details). Rows are split by hairlines; pass `action` for a control at the end of a row (Copy).
 */
export function SettingsDetails({
  items,
  className,
}: {
  items: { label: React.ReactNode; value: React.ReactNode; action?: React.ReactNode }[]
  className?: string
}) {
  return (
    <dl className={cn('flex flex-col divide-y divide-border', className)}>
      {items.map((item, i) => (
        <div key={i} className="flex min-h-11 items-center gap-4 py-2">
          <dt className="w-40 shrink-0 text-sm text-foreground-secondary">{item.label}</dt>
          <dd className="flex min-w-0 flex-1 items-center gap-2 text-sm text-foreground">{item.value}</dd>
          {item.action && <div className="flex shrink-0 items-center">{item.action}</div>}
        </div>
      ))}
    </dl>
  )
}
