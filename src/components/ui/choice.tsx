'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'
import { Checkbox } from '@/components/ui/checkbox'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'

/*
 * Things you pick by clicking them, when a Select would hide the options.
 *
 *   ChoiceChip   a toggle pill in a row of options (platforms, topics). Any number can be on.
 *   ChoiceTile   a bordered option with a title, optional description and a checkbox (plans,
 *                prompts, competitors to track).
 *   RadioTiles   exactly one of a few options that each need a line of explanation: the same tile
 *                with a radio. Two to five short options without explanations: SegmentedControl.
 *
 * Selected is the same black ring and light fill as an active filter, so "this is chosen" reads
 * the same everywhere. For exactly one of two to five values, use SegmentedControl instead.
 */

const choiceBase = cn(
  'inset-ring inset-ring-input bg-background text-foreground transition-[background-color,box-shadow] duration-150',
  'hover:inset-ring-border-emphasis aria-pressed:bg-hover aria-pressed:inset-ring-foreground',
  'aria-checked:bg-hover aria-checked:inset-ring-foreground',
  'disabled:pointer-events-none disabled:opacity-50',
)

export function ChoiceChip({
  selected,
  onSelectedChange,
  icon,
  children,
  className,
  disabled,
}: {
  selected: boolean
  onSelectedChange: (selected: boolean) => void
  /** An icon element or image URL shown before the label. */
  icon?: React.ReactNode
  children: React.ReactNode
  className?: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={() => onSelectedChange(!selected)}
      className={cn(
        choiceBase,
        'inline-flex h-8 items-center gap-2 rounded-field px-3 text-sm font-ui [&_img]:size-4 [&_svg]:size-4 [&_svg]:shrink-0',
        className,
      )}
    >
      {typeof icon === 'string' ? <img src={icon} alt="" className="rounded-sm object-contain" /> : icon}
      {children}
    </button>
  )
}

export function ChoiceTile({
  selected,
  onSelectedChange,
  title,
  description,
  media,
  aside,
  className,
  disabled,
  wrap = false,
  ...rest
}: Omit<React.HTMLAttributes<HTMLDivElement>, 'title' | 'onClick' | 'onKeyDown'> & {
  selected: boolean
  onSelectedChange: (selected: boolean) => void
  title: React.ReactNode
  /** Let a long title wrap instead of truncating (prompts, sentences). */
  wrap?: boolean
  description?: React.ReactNode
  /** Leading avatar, logo or icon. */
  media?: React.ReactNode
  /** Right side, before the checkbox: a count, a badge. */
  aside?: React.ReactNode
  className?: string
  disabled?: boolean
}) {
  return (
    <div
      {...rest}
      role="checkbox"
      aria-checked={selected}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      onClick={() => !disabled && onSelectedChange(!selected)}
      onKeyDown={(e) => {
        if (disabled || (e.key !== ' ' && e.key !== 'Enter')) return
        e.preventDefault()
        onSelectedChange(!selected)
      }}
      className={cn(
        choiceBase,
        'flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left',
        disabled && 'pointer-events-none opacity-50',
        className,
      )}
    >
      {media}
      <div className="min-w-0 flex-1">
        <div className={cn('text-sm font-ui text-foreground', wrap ? 'whitespace-normal' : 'truncate')}>{title}</div>
        {description && <div className="text-xs text-foreground-secondary">{description}</div>}
      </div>
      {aside}
      <Checkbox checked={selected} tabIndex={-1} aria-hidden className="pointer-events-none" />
    </div>
  )
}

export interface RadioTileOption<T extends string> {
  value: T
  title: React.ReactNode
  description?: React.ReactNode
}

export function RadioTiles<T extends string>({
  value,
  onValueChange,
  options,
  disabled,
  className,
  ...rest
}: {
  value: T
  onValueChange: (value: T) => void
  options: RadioTileOption<T>[]
  disabled?: boolean
  className?: string
} & Pick<React.AriaAttributes, 'aria-label' | 'aria-labelledby'>) {
  return (
    <RadioGroup
      {...rest}
      value={value}
      disabled={disabled}
      onValueChange={(v) => onValueChange(v as T)}
      className={cn('gap-2', className)}
    >
      {options.map((o) => (
        <label
          key={o.value}
          className={cn(
            'inset-ring inset-ring-input bg-background transition-[background-color,box-shadow] duration-150',
            'flex items-center gap-3 rounded-xl px-3 py-2.5',
            'has-data-[state=checked]:bg-hover has-data-[state=checked]:inset-ring-foreground',
            disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:inset-ring-border-emphasis',
          )}
        >
          <div className="min-w-0 flex-1">
            <div className="text-sm font-ui text-foreground">{o.title}</div>
            {o.description && <div className="text-xs text-foreground-secondary">{o.description}</div>}
          </div>
          <RadioGroupItem value={o.value} />
        </label>
      ))}
    </RadioGroup>
  )
}
