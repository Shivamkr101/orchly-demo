import * as React from 'react'

import { cn } from '@/lib/utils'
import { SectionHeader } from '@/components/ui/section'
import { Label } from '@/components/ui/label'
import { infoTip } from '@/components/ui/info-tip'

/*
 * The layout of a settings form inside a drawer or a dialog, on the settings page's type scale
 * (16px medium group titles over a 14px secondary line). Groups are split by a hairline; inside a
 * group, fields stack 20px apart. Use Field for a control that sits under its label and FieldRow for
 * one that sits to the right of it (a switch, a short number).
 *
 *   <SheetBody>
 *     <FormSections>
 *       <FormSection title="Find" description="Where new opportunities come from.">
 *         <FieldRow label="Look for new opportunities" hint="One scan a week." control={<Switch … />} />
 *         <Field label="Never contact" hint="…"><TagInput … /></Field>
 *       </FormSection>
 *       <FormSection title="Qualify" badge={<Badge>Soon</Badge>} actions={<Button …/>}>…</FormSection>
 *     </FormSections>
 *   </SheetBody>
 *
 * Section (ui/section.tsx) stays the compact titled block for use inside a group or a card.
 */
export function FormSections({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn('flex flex-col divide-y divide-border [&>*]:py-6 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0', className)}>
      {children}
    </div>
  )
}

export function FormSection({
  title,
  description,
  info,
  badge,
  actions,
  className,
  children,
}: {
  title: React.ReactNode
  /** One short line. Longer reasoning goes in `info`. */
  description?: React.ReactNode
  /** The (i) beside the title: a string, or an <InfoTip>. */
  info?: React.ReactNode
  /** Beside the title: a count, a status. */
  badge?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  children?: React.ReactNode
}) {
  return (
    <section className={cn('flex flex-col gap-5', className)}>
      <SectionHeader title={title} description={description} info={info} badge={badge} actions={actions} />
      {children}
    </section>
  )
}

/*
 * A field whose control sits to the right of its label: switches, a pair of short numbers. The label,
 * its (i) and a one-line hint on the left; the control on the right, centred on the label.
 */
export function FieldRow({
  label,
  htmlFor,
  hint,
  info,
  control,
  className,
}: {
  label: React.ReactNode
  htmlFor?: string
  hint?: React.ReactNode
  info?: React.ReactNode
  control: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex items-center justify-between gap-4', className)} data-slot="field-row">
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex items-center gap-1">
          <Label htmlFor={htmlFor}>{label}</Label>
          {infoTip(info)}
        </div>
        {hint && <p className="text-xs text-foreground-secondary">{hint}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{control}</div>
    </div>
  )
}
