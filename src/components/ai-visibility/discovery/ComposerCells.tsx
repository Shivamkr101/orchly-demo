'use client'
/**
 * The editable cells of the prompt composer's table. Each stops its keystrokes reaching the table
 * or the dialog around it (INLINE), since the table has its own keyboard handling.
 */
import { CheckIcon, ChevronDownIcon, LockClosedIcon, SparklesIcon, XMarkIcon } from '@heroicons/react/24/outline'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { nextOptionColor } from '@/components/ui/option-color'
import { ALL_PLATFORMS } from '@/lib/entitlements/platforms'
import { platformLogo, platformName } from '@/lib/platforms'
import { UNIQUE_COUNTRIES } from '@/lib/constants/countries'
import type { PromptTag, TagColor } from '@/hooks/usePromptTags'
import { cn } from '@/lib/utils'
import type { Market } from '@/lib/prompt-discovery/types'
import { LABEL_OPTIONS, PromptLabelValue, type PromptLabelKind } from '../prompts/PromptLabels'
import { TagPickerPanel, tagTone } from '../prompts/PromptTags'
import { plural, type DraftRow } from './drafts'

const COUNTRY_BY_CODE = new Map(UNIQUE_COUNTRIES.map((c) => [c.code, c]))
const flagOf = (code: string) => COUNTRY_BY_CODE.get(code)?.flag ?? ''

/** Stops a keystroke in an editor reaching the table or a dialog (Escape is handled by the dialog). */
export const INLINE = { 'data-inline-edit': true } as const

export const draftTagId = (name: string) => `draft:${name.trim().toLowerCase()}`

export function PromptTextCell({ value, autoFocus, onFocused, onChange, onEnter, onPasteLines, onBackspaceEmpty, onRemove }: {
  value: string
  onRemove: () => void
  autoFocus: boolean
  onFocused: () => void
  onChange: (v: string) => void
  /** Enter: a new row after this one. Absent: Enter just ends the edit. */
  onEnter?: () => void
  onPasteLines: (first: string, rest: string[]) => void
  onBackspaceEmpty?: () => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${el.scrollHeight}px`
  }, [value])

  useEffect(() => {
    if (!autoFocus || !ref.current) return
    const el = ref.current
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
    onFocused()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus])

  return (
    <div className="relative">
      <textarea
        ref={ref}
        {...INLINE}
        rows={1}
        value={value}
        placeholder="Type a prompt"
        aria-label="Prompt"
        onChange={(e) => onChange(e.target.value.replace(/\r?\n/g, ' '))}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            if (onEnter) onEnter()
            else e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            e.currentTarget.blur()
          } else if (e.key === 'Backspace' && !value && onBackspaceEmpty) {
            e.preventDefault()
            onBackspaceEmpty()
          }
        }}
        onPaste={(e) => {
          const lines = e.clipboardData.getData('text').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
          if (lines.length < 2) return
          e.preventDefault()
          const el = e.currentTarget
          // Pasted at the end of a written prompt: every line is a new row. Otherwise the first line
          // goes where the caret is and the rest become rows.
          if (value.trim() && el.selectionStart === value.length && el.selectionEnd === value.length) onPasteLines(value, lines)
          else onPasteLines(value.slice(0, el.selectionStart) + lines[0] + value.slice(el.selectionEnd), lines.slice(1))
        }}
        className={cn(
          '-mx-1.5 block w-[calc(100%+0.75rem)] resize-none overflow-hidden rounded-md bg-transparent px-1.5 py-1 text-sm leading-5 text-foreground outline-none',
          'pr-8 placeholder:text-muted-foreground hover:bg-hover focus:bg-background focus:inset-ring focus:inset-ring-foreground',
        )}
      />
      {/* Remove sits inside the prompt cell rather than in a column of its own, to keep the table narrow. */}
      <Button
        variant="ghost"
        size="icon-xs"
        className="absolute top-0.5 -right-1 opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100"
        onClick={onRemove}
        aria-label="Remove prompt"
        title="Remove prompt"
      >
        <XMarkIcon />
      </Button>
    </div>
  )
}

export function MenuCell<V extends string>({ value, options, onChange, extra, children }: {
  value: V | null
  options: { value: V; label: string; icon?: React.ComponentType<React.SVGProps<SVGSVGElement>> }[]
  onChange: (v: V) => void
  /** Items under a separator, e.g. "Automatic". */
  extra?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="flex min-h-7 w-full min-w-0 cursor-pointer items-center py-1 text-left">
          {children}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        {options.map((o) => (
          <DropdownMenuItem key={o.value} onSelect={() => onChange(o.value)}>
            {o.icon && <o.icon />}
            <span className="min-w-0 flex-1 truncate">{o.label}</span>
            {value === o.value && <CheckIcon />}
          </DropdownMenuItem>
        ))}
        {extra && (
          <>
            <DropdownMenuSeparator />
            {extra}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function LabelCell({ row, kind, onChange }: {
  row: DraftRow
  kind: PromptLabelKind
  onChange: (value: string | null) => void
}) {
  const value = row[kind]
  return (
    <MenuCell
      value={value}
      options={LABEL_OPTIONS[kind]}
      onChange={onChange}
      extra={row.original[kind] == null && value != null ? (
        <DropdownMenuItem onSelect={() => onChange(null)}>
          <SparklesIcon />
          Automatic
        </DropdownMenuItem>
      ) : undefined}
    >
      {value ? <PromptLabelValue kind={kind} value={value} /> : <span className="truncate text-sm text-muted-foreground">Automatic</span>}
    </MenuCell>
  )
}


export function TagsCell({ tags, all, onChange }: {
  tags: string[]
  /** Workspace tags plus names only drafts use so far. */
  all: PromptTag[]
  onChange: (tags: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  // Tags made in this picker, until the row carries them.
  const made = useRef(new Map<string, PromptTag>())
  const list = useMemo(() => [...all, ...[...made.current.values()].filter((m) => !all.some((t) => t.id === m.id))], [all, open]) // eslint-disable-line react-hooks/exhaustive-deps
  const idOf = (name: string) => list.find((t) => t.name.toLowerCase() === name.toLowerCase())?.id ?? draftTagId(name)
  const selected = tags.map(idOf)

  const toggle = (id: string, on: boolean) => {
    const tag = list.find((t) => t.id === id) ?? made.current.get(id)
    if (!tag) return
    onChange(on ? tags.filter((t) => t.toLowerCase() !== tag.name.toLowerCase()) : [...tags, tag.name])
  }

  const onCreate = async (name: string) => {
    const clean = name.trim().replace(/\s+/g, ' ').slice(0, 60)
    if (!clean) return null
    const tag: PromptTag = { id: draftTagId(clean), name: clean, color: nextOptionColor(list.length) as TagColor, prompt_count: 0 }
    made.current.set(tag.id, tag)
    return tag
  }

  const chips = tags.map((name) => list.find((t) => t.name.toLowerCase() === name.toLowerCase()) ?? { name, color: 'gray' as TagColor })

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="group/tags flex min-h-7 w-full min-w-0 cursor-pointer flex-wrap items-center gap-1 py-1 text-left">
          {chips.length ? chips.map((t) => (
            <Badge key={t.name} size="lg" tone={tagTone(t.color)} className="max-w-full min-w-0" title={t.name}>
              <span className="truncate">{t.name}</span>
            </Badge>
          )) : (
            <span className="text-sm text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/tags:opacity-100">
              Add tag
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="bottom" sideOffset={4} className="w-64 p-0" {...INLINE}>
        <TagPickerPanel tags={list} selected={selected} onToggle={toggle} onCreate={onCreate} emptyText="No tags yet. Type a name to create one." />
      </PopoverContent>
    </Popover>
  )
}

export function MarketCell({ country, markets, onChange }: { country: string; markets: Market[]; onChange: (c: string) => void }) {
  const [open, setOpen] = useState(false)
  const ordered = useMemo(() => {
    const first = markets.map((m) => m.country)
    return [
      ...first.map((c) => COUNTRY_BY_CODE.get(c)).filter(Boolean) as typeof UNIQUE_COUNTRIES,
      ...UNIQUE_COUNTRIES.filter((c) => !first.includes(c.code)),
    ]
  }, [markets])
  return (
    // Modal: the dialog's scroll lock otherwise swallows the wheel over a list portalled outside it.
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex min-h-7 w-full min-w-0 cursor-pointer items-center gap-1.5 py-1 text-left text-sm"
          title={COUNTRY_BY_CODE.get(country)?.name}
        >
          <span aria-hidden>{flagOf(country)}</span>
          {/* The code fits the column; the full name is in the tooltip and the list. */}
          <span className="truncate">{country}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0" {...INLINE}>
        <Command>
          <CommandInput autoFocus placeholder="Find a country" />
          <CommandList className="max-h-64">
            <CommandEmpty>No country matches that.</CommandEmpty>
            <CommandGroup>
              {ordered.map((c) => (
                <CommandItem
                  key={c.code}
                  kind="option"
                  value={`${c.code} ${c.name}`}
                  onSelect={() => { onChange(c.code); setOpen(false) }}
                >
                  <span aria-hidden>{c.flag}</span>
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  {c.code === country && <CheckIcon />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** Every platform with a checkbox; ones outside the plan are listed but locked. */
export function ModelsCell({ models, allowed, onChange }: { models: string[]; allowed: string[]; onChange: (m: string[]) => void }) {
  const on = ALL_PLATFORMS.filter((p) => allowed.includes(p) && models.includes(p))
  const shown = on.slice(0, 4)
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="group/models flex min-h-7 w-full min-w-0 cursor-pointer items-center gap-1.5 py-1 text-left"
          aria-label={`Models: ${on.map(platformName).join(', ') || 'none'}`}
        >
          {on.length ? (
            <span className="flex items-center gap-1">
              {shown.map((p) => <img key={p} src={platformLogo(p)} alt="" className="size-4 object-contain" />)}
              {on.length > shown.length && <span className="text-xs tabular-nums text-muted-foreground">+{on.length - shown.length}</span>}
            </span>
          ) : (
            <span className="text-sm text-muted-foreground">No models</span>
          )}
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/models:opacity-100" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72" {...INLINE}>
        <DropdownMenuLabel>{plural(on.length, 'model')} selected</DropdownMenuLabel>
        {ALL_PLATFORMS.map((p) => {
          const inPlan = allowed.includes(p)
          const checked = inPlan && models.includes(p)
          return (
            <DropdownMenuCheckboxItem
              key={p}
              checked={checked}
              disabled={!inPlan}
              // Keep the menu open so several can be switched in one go.
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(v) => {
                const next = v ? [...models.filter((m) => m !== p), p] : models.filter((m) => m !== p)
                // A prompt with no model would never run, so the last one stays on.
                if (next.some((m) => allowed.includes(m))) onChange(next)
              }}
            >
              <img src={platformLogo(p)} alt="" className={cn(!inPlan && 'grayscale')} />
              <span className="min-w-0 flex-1 truncate">{platformName(p)}</span>
              {!inPlan && (
                <span className="mr-1 flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                  <LockClosedIcon className="size-3.5!" />
                  Not in plan
                </span>
              )}
            </DropdownMenuCheckboxItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
