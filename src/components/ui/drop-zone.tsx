'use client'
import { ArrowUpTrayIcon } from '@heroicons/react/24/outline'

import * as React from 'react'

import { cn } from '@/lib/utils'
import { Spinner } from '@/components/ui/spinner'

/*
 * An upload target: a dashed zone where the whole box is the control.
 * Click it (or press Enter on it) to pick files, or drop them on it; the ring turns black while a
 * file is over it. It is also the empty state of an upload section, so a section never needs both.
 *
 *   <DropZone accept="image/*" multiple onFiles={upload} title="Drop images here" description="PNG or JPG" />
 *
 * `compact` is the smaller tile that sits beside uploaded items in a grid (an "add one more" slot).
 */
export interface DropZoneProps {
  onFiles: (files: File[]) => void
  accept?: string
  multiple?: boolean
  disabled?: boolean
  busy?: boolean
  title: string
  description?: React.ReactNode
  /** Extra content under the description, such as a row of examples. */
  children?: React.ReactNode
  compact?: boolean
  className?: string
}

export function DropZone({ onFiles, accept, multiple, disabled, busy, title, description, children, compact, className }: DropZoneProps) {
  const input = React.useRef<HTMLInputElement>(null)
  const [over, setOver] = React.useState(false)
  const off = disabled || busy
  return (
    <div
      role="button"
      tabIndex={off ? -1 : 0}
      aria-disabled={off || undefined}
      onClick={() => !off && input.current?.click()}
      onKeyDown={(e) => { if (!off && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); input.current?.click() } }}
      onDragOver={(e) => { e.preventDefault(); if (!off) setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!off && e.dataTransfer.files.length) onFiles(Array.from(e.dataTransfer.files)) }}
      className={cn(
        'flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl text-center outline-1 -outline-offset-1 outline-dashed transition-colors',
        'focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-foreground',
        compact ? 'p-4' : 'min-h-40 px-6 py-8',
        over ? 'bg-hover outline-foreground' : 'bg-subtle outline-border-emphasis hover:bg-hover',
        off && 'cursor-default opacity-60',
        className,
      )}
    >
      <span className="flex size-10 items-center justify-center rounded-xl bg-background shadow-control">
        {busy ? <Spinner /> : <ArrowUpTrayIcon className="size-5 text-muted-foreground" />}
      </span>
      <div className="flex flex-col gap-0.5">
        <p className="text-sm font-medium text-foreground">{title}</p>
        {description && <p className="text-xs text-foreground-secondary">{description}</p>}
      </div>
      {children}
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => { if (e.target.files?.length) onFiles(Array.from(e.target.files)); e.target.value = '' }}
      />
    </div>
  )
}
