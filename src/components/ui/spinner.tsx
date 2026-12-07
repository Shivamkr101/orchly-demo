import { ArrowPathIcon } from '@heroicons/react/24/outline'
import * as React from 'react'

import { cn } from '@/lib/utils'

/* The one loading indicator for inline waits. Sized like an icon (16px); inherits colour. */
function Spinner({ className, ...props }: React.ComponentProps<typeof ArrowPathIcon>) {
  return (
    <ArrowPathIcon
      role="status"
      aria-label="Loading"
      className={cn('size-4 shrink-0 animate-spin text-muted-foreground', className)}
      {...props}
    />
  )
}

export { Spinner }
