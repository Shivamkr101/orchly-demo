'use client'
import { CheckIcon, MinusIcon } from '@heroicons/react/24/outline'

import * as React from 'react'
import * as CheckboxPrimitive from '@radix-ui/react-checkbox'

import { cn } from '@/lib/utils'

/*
 * 16px, radius 5. Checked and indeterminate are black with a white mark. The mark's size and colour
 * are important so a container that styles icons (a menu row, a button) never repaints it.
 */
const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>
>(({ className, ...props }, ref) => (
  <CheckboxPrimitive.Root
    ref={ref}
    data-slot="checkbox"
    className={cn(
      'peer inline-flex size-4 shrink-0 items-center justify-center rounded-md bg-background text-primary-foreground',
      'inset-ring inset-ring-border-emphasis transition-colors duration-200',
      'hover:inset-ring-foreground-secondary',
      'data-[state=checked]:bg-primary data-[state=checked]:inset-ring-primary',
      'data-[state=indeterminate]:bg-primary data-[state=indeterminate]:inset-ring-primary',
      'disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
    {...props}
  >
    <CheckboxPrimitive.Indicator className="flex items-center justify-center">
      {props.checked === 'indeterminate' ? (
        <MinusIcon className="size-3! text-primary-foreground!" strokeWidth={2.5} />
      ) : (
        <CheckIcon className="size-3! text-primary-foreground!" strokeWidth={2.5} />
      )}
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
))
Checkbox.displayName = CheckboxPrimitive.Root.displayName

/*
 * A checkbox with its label (and an optional line under it), the whole row clickable. The one way
 * to put a labelled checkbox in a form; stack several in a flex column for a list of options.
 *
 *   <CheckboxField checked={on} onCheckedChange={setOn} label="AI search" description="Visibility and citations" />
 */
function CheckboxField({
  checked,
  onCheckedChange,
  label,
  description,
  icon,
  size = 'md',
  disabled,
  className,
}: {
  checked: boolean | 'indeterminate'
  onCheckedChange: (checked: boolean) => void
  label: React.ReactNode
  description?: React.ReactNode
  /** A neutral glyph between the box and the label. */
  icon?: React.ReactNode
  /** sm: a quiet option in a toolbar or a panel footer, smaller and secondary. */
  size?: 'sm' | 'md'
  disabled?: boolean
  className?: string
}) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-2.5 select-none has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50',
        size === 'sm' ? 'gap-2 text-xs text-foreground-secondary' : 'text-sm text-foreground',
        className,
      )}
    >
      <Checkbox checked={checked} onCheckedChange={(v) => onCheckedChange(v === true)} disabled={disabled} className="mt-0.5" />
      {icon && <span className="mt-0.5 flex shrink-0 text-muted-foreground [&_img]:size-4 [&_svg]:size-4">{icon}</span>}
      <span className="flex min-w-0 flex-col">
        <span>{label}</span>
        {description && <span className="text-xs text-foreground-secondary">{description}</span>}
      </span>
    </label>
  )
}

export { Checkbox, CheckboxField }
