'use client'
/** Pieces both fan-out tables share: copy and model icons, and the listing under an expanded row. */
import { ClipboardIcon, CheckIcon } from '@heroicons/react/24/outline'
import { useState } from 'react'
import Image from 'next/image'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { hasPlatformLogo, platformLogo, platformName } from '@/lib/platforms'

export type DayParams = { start_date: string; end_date: string }

/** Copy to clipboard, with a tick for a moment after. */
export function CopyButton({ text, className = '' }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      onClick={(e) => {
        e.stopPropagation()
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
      }}
      className={className}
      title="Copy to clipboard"
      aria-label="Copy to clipboard"
    >
      {copied ? <CheckIcon /> : <ClipboardIcon />}
    </Button>
  )
}

/** Platform logos without labels; a platform with no logo shows its id. */
export function ModelIcons({ models, alignRight = false }: { models: string[]; alignRight?: boolean }) {
  return (
    <div className={`flex items-center gap-1.5 flex-wrap ${alignRight ? 'justify-end' : ''}`}>
      {models.map(m =>
        hasPlatformLogo(m) ? (
          <Image
            key={m}
            src={platformLogo(m)}
            alt={m}
            width={20}
            height={20}
            className="rounded-sm"
            title={platformName(m)}
          />
        ) : (
          <span key={m} className="text-xs text-muted-foreground capitalize">{m}</span>
        )
      )}
    </div>
  )
}

export interface SubTableRow {
  key: string
  index: number
  models: string[]
  text: string
  count: number
}

/** The inner listing shown when a row is expanded. Same shape for both tables. */
export function SubTable({ header, rows }: { header: string[]; rows: SubTableRow[] }) {
  return (
    <div className="py-2 pl-12 pr-6">
      <div className="grid grid-cols-[32px_1fr_80px] gap-3 border-b border-border px-3 py-2 text-xs font-ui text-foreground-secondary">
        <div>{header[0]}</div>
        <div>{header[1]}</div>
        <div className="text-right">{header[2]}</div>
      </div>
      {rows.map((r) => (
        <div
          key={r.key}
          className="group grid grid-cols-[32px_1fr_80px] items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0 hover:bg-hover"
        >
          <div className="text-xs text-muted-foreground">{r.index}</div>
          <div className="flex min-w-0 items-center gap-2">
            <ModelIcons models={r.models} />
            <span className="truncate text-sm text-foreground">{r.text}</span>
            <CopyButton text={r.text} className="shrink-0 opacity-0 group-hover:opacity-100" />
          </div>
          <div className="text-right text-sm text-foreground">{r.count}</div>
        </div>
      ))}
    </div>
  )
}

export function SubTableSkeleton() {
  return (
    <div className="space-y-2 px-6 py-4">
      {[1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}
    </div>
  )
}
