import { type IconComponent } from '@/components/icons'
import * as React from 'react'
import type { VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'
import { fieldShell } from '@/components/ui/field-shell'

/*
 * Text input. Pass `icon` for a leading icon (search boxes) and `trailing` for a suffix such as a
 * unit, a kbd hint or a clear button; `addon` for leading text such as "https://". The shell wraps
 * them all so the ring surrounds everything.
 */
export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'>,
    Pick<VariantProps<typeof fieldShell>, 'size'> {
  icon?: IconComponent
  /** Fixed text before the value, e.g. "https://". */
  addon?: React.ReactNode
  trailing?: React.ReactNode
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, size, icon: Icon, addon, trailing, ...props }, ref) => (
    <div className={cn(fieldShell({ size }), 'flex items-center gap-2 px-3', className)} data-slot="input">
      {Icon && (
        <Icon
          className="size-4.5 shrink-0 text-muted-foreground transition-colors group-focus-within/field:text-foreground"
          aria-hidden
        />
      )}
      {addon && <span className="-mr-1.5 shrink-0 text-muted-foreground select-none">{addon}</span>}
      <input
        ref={ref}
        type={type}
        className="h-full min-w-0 flex-1 bg-transparent py-1 outline-none placeholder:text-muted-foreground file:mr-2 file:border-0 file:bg-transparent file:text-sm"
        {...props}
      />
      {trailing}
    </div>
  ),
)
Input.displayName = 'Input'

export { Input }
