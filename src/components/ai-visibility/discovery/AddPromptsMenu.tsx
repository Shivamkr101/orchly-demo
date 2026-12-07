'use client'
import { ArrowUpTrayIcon, ChevronDownIcon, PencilSquareIcon, PlusIcon, SparklesIcon } from '@heroicons/react/24/outline'

/**
 * The "Add prompts" button wherever prompts are added: Research with Orchly AI, Write custom prompts and
 * Import CSV. All three end in the same PromptComposer and the same save, and all three dialogs
 * live here so a page only places the button.
 */

import React, { useState } from 'react'
import dynamic from 'next/dynamic'
import { Button, type ButtonProps } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

// The dialogs (the composer, CSV parsing, research) load when the menu is first opened, not with the page.
const loadDiscovery = () => import('./DiscoveryDialog')
const loadWrite = () => import('./WritePromptsDialog')
const loadCsv = () => import('./ImportCsvDialog')
const DiscoveryDialog = dynamic(() => loadDiscovery().then((m) => m.DiscoveryDialog), { ssr: false })
const WritePromptsDialog = dynamic(() => loadWrite().then((m) => m.WritePromptsDialog), { ssr: false })
const ImportCsvDialog = dynamic(() => loadCsv().then((m) => m.ImportCsvDialog), { ssr: false })

type Open = 'discover' | 'write' | 'csv' | null

export function AddPromptsMenu({ onAdded, topicId, size, disabled }: {
  /** After a save, for pages that keep their own copy of counts. */
  onAdded?: () => void
  /** The topic the page is showing, where written prompts start. */
  topicId?: string | null
  size?: ButtonProps['size']
  disabled?: boolean
}) {
  const [open, setOpen] = useState<Open>(null)
  // Each dialog mounts on its first open and stays, so closing it still animates.
  const [used, setUsed] = useState<Set<Exclude<Open, null>>>(() => new Set())
  const show = (which: Exclude<Open, null>) => { setUsed((u) => (u.has(which) ? u : new Set(u).add(which))); setOpen(which) }
  const setter = (which: Exclude<Open, null>) => (v: boolean) => (v ? show(which) : setOpen(null))
  const warm = () => { void loadDiscovery(); void loadWrite(); void loadCsv() }

  return (
    <>
      <DropdownMenu onOpenChange={(o) => { if (o) warm() }}>
        <DropdownMenuTrigger asChild>
          <Button size={size} disabled={disabled} onMouseEnter={warm} onFocus={warm}>
            <PlusIcon />
            Add prompts
            <ChevronDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => show('discover')}>
            <SparklesIcon />
            Research with Orchly AI
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => show('write')}>
            <PencilSquareIcon />
            Write custom prompts
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => show('csv')}>
            <ArrowUpTrayIcon />
            Import CSV
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {used.has('discover') && <DiscoveryDialog open={open === 'discover'} onOpenChange={setter('discover')} onAdded={onAdded} />}
      {used.has('write') && <WritePromptsDialog open={open === 'write'} onOpenChange={setter('write')} onAdded={onAdded} topicId={topicId} />}
      {used.has('csv') && <ImportCsvDialog open={open === 'csv'} onOpenChange={setter('csv')} onAdded={onAdded} />}
    </>
  )
}
