'use client'
import { CheckIcon, DocumentDuplicateIcon } from '@heroicons/react/24/outline'

import * as React from 'react'

import { cn } from '@/lib/utils'
import { Button, type ButtonProps } from '@/components/ui/button'

/* Copies text and confirms for a moment. `label` shows words beside the icon ("Copy"). */
export function CopyButton({
  value,
  label,
  variant = 'ghost',
  size,
  className,
}: {
  value: string
  label?: string
  variant?: ButtonProps['variant']
  size?: ButtonProps['size']
  className?: string
}) {
  const [copied, setCopied] = React.useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(value)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <Button
      variant={variant}
      size={size ?? (label ? 'sm' : 'icon-sm')}
      aria-label={label ? undefined : 'Copy'}
      onClick={() => void copy()}
      className={className}
    >
      {copied ? <CheckIcon /> : <DocumentDuplicateIcon />}
      {label && (copied ? 'Copied' : label)}
    </Button>
  )
}

/*
 * A snippet to paste into a terminal or a config file, with a copy button. `copyValue` is what gets
 * copied when it differs from what is shown (a command wrapped across lines for reading).
 */
export function CodeBlock({ code, copyValue, className }: { code: string; copyValue?: string; className?: string }) {
  return (
    <div className={cn('relative', className)}>
      <pre className="overflow-x-auto rounded-xl bg-subtle p-4 pr-12 font-mono text-xs leading-5 whitespace-pre text-foreground inset-ring inset-ring-border">
        {code}
      </pre>
      <CopyButton value={copyValue ?? code} className="absolute top-2 right-2" />
    </div>
  )
}
