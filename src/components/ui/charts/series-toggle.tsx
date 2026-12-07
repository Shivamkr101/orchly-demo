'use client'
import { CheckIcon } from '@heroicons/react/24/outline'

import * as React from 'react'
import { type IconComponent } from '@/components/icons'
import { cn } from '@/lib/utils'

/*
 * Turns one chart series on or off. The box fills with the series' colour when shown and is empty
 * when hidden, so one mark says both "on" and "which line is this".
 *
 *   <SeriesToggle color={c} checked={on} onCheckedChange={setOn} />             box only
 *   <SeriesToggle color={c} checked={on} onCheckedChange={setOn} label="Bot" />  a labelled legend switch
 *
 * Its own control: a click never also reaches the tile, row or legend item around it.
 */
export function SeriesToggle({
  color, checked, onCheckedChange, label, icon: Icon, disabled, className,
}: {
  color: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  /** Text beside the box; the box and label then toggle together. */
  label?: React.ReactNode
  icon?: IconComponent
  disabled?: boolean
  className?: string
}) {
  const box = (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-4 shrink-0 items-center justify-center rounded-md text-primary-foreground transition-colors',
        !checked && 'inset-ring inset-ring-border-emphasis',
      )}
      style={checked ? { backgroundColor: color } : undefined}
    >
      {checked && <CheckIcon className="size-3" strokeWidth={2.5} />}
    </span>
  )
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label ? undefined : 'Show in chart'}
      title={label ? undefined : 'Show in chart'}
      disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onCheckedChange(!checked) }}
      className={cn(
        'inline-flex shrink-0 items-center gap-2 disabled:cursor-not-allowed disabled:opacity-50',
        label != null && 'cursor-pointer text-sm text-foreground-secondary',
        className,
      )}
    >
      {box}
      {Icon && <Icon className="size-4 text-muted-foreground" />}
      {label}
    </button>
  )
}
