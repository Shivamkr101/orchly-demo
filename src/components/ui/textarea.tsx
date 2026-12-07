import * as React from 'react'

import { cn } from '@/lib/utils'
import { fieldShell } from '@/components/ui/field-shell'

type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    data-slot="textarea"
    className={cn(
      fieldShell(),
      'field-sizing-content min-h-20 resize-y px-3 py-2 outline-none placeholder:text-muted-foreground focus:inset-ring-foreground',
      className,
    )}
    {...props}
  />
))
Textarea.displayName = 'Textarea'

export { Textarea }
