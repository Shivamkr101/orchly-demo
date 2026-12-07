import * as React from 'react'

import { cn } from '@/lib/utils'
import { Label } from '@/components/ui/label'
import { infoTip } from '@/components/ui/info-tip'

/*
 * A labelled form control: label, the control, then a hint or an error underneath.
 *
 *   <Field label="First name" hint="As it appears on invoices" error={errors.name}>
 *     <Input id="name" … />
 *   </Field>
 *
 * `info` puts an (i) beside the label for the reasoning a one-line hint cannot hold.
 */
export interface FieldProps extends React.HTMLAttributes<HTMLDivElement> {
  label?: React.ReactNode
  htmlFor?: string
  optional?: boolean
  hint?: React.ReactNode
  /** The (i) beside the label: a string, or an <InfoTip>. */
  info?: React.ReactNode
  error?: React.ReactNode
}

export function Field({ label, htmlFor, optional, hint, info, error, className, children, ...props }: FieldProps) {
  const labelEl = label && (
    <Label htmlFor={htmlFor}>
      {label}
      {optional && <span className="font-normal text-muted-foreground">(optional)</span>}
    </Label>
  )
  return (
    <div className={cn('flex flex-col gap-1', className)} data-slot="field" {...props}>
      {label && (info ? <div className="flex items-center gap-1">{labelEl}{infoTip(info)}</div> : labelEl)}
      {children}
      {error ? (
        <p className="text-xs text-danger">{error}</p>
      ) : hint ? (
        <p className="text-xs text-foreground-secondary">{hint}</p>
      ) : null}
    </div>
  )
}
