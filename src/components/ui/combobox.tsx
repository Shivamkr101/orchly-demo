'use client'
import { CheckIcon, ChevronDownIcon, LockClosedIcon } from '@heroicons/react/24/outline'

import * as React from 'react'
import type { VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'
import { fieldShell } from '@/components/ui/field-shell'
import { optionIndicator, optionMedia } from '@/components/ui/menu-styles'
import { Badge } from '@/components/ui/badge'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'

/*
 * Pick from a list you can search: one value, or several with `multiple`.
 * Short fixed lists without search use Select. Spec §6 / §7.
 *
 *   <Combobox options={countries} value={code} onValueChange={setCode} />
 *   <Combobox multiple options={platforms} value={ids} onValueChange={setIds} />
 */

export interface ComboboxOption {
  value: string
  label: string
  /** An icon element, or an image URL (logos, flags). */
  icon?: React.ReactNode | string
  /** Options sharing a group render under one heading. */
  group?: string
  /** Shown but not selectable, e.g. an add-on the workspace does not have. */
  locked?: boolean
  lockedReason?: string
  /** Extra text the search matches on, e.g. a native-language name. */
  keywords?: string[]
  /** Drawn in the list instead of the label, e.g. a coloured chip. Search still matches the label. */
  content?: React.ReactNode
}

interface BaseProps extends Pick<VariantProps<typeof fieldShell>, 'size' | 'active'> {
  options: ComboboxOption[]
  placeholder?: string
  searchPlaceholder?: string
  emptyMessage?: string
  className?: string
  disabled?: boolean
  /** Clicking a locked option calls this instead of selecting it (e.g. open billing). */
  onLockedClick?: (option: ComboboxOption) => void
  /** The trigger's text when something is chosen, in place of the default first label (+N). */
  renderValue?: (selected: string[]) => React.ReactNode
}

interface SingleProps extends BaseProps {
  multiple?: false
  value?: string
  onValueChange: (value: string) => void
}

interface MultipleProps extends BaseProps {
  multiple: true
  value: string[]
  onValueChange: (value: string[]) => void
}

export type ComboboxProps = SingleProps | MultipleProps

function OptionIcon({ icon }: { icon: ComboboxOption['icon'] }) {
  if (!icon) return null
  if (typeof icon === 'string') return <img src={icon} alt="" className={optionMedia} />
  return <>{icon}</>
}

export function Combobox(props: ComboboxProps) {
  const {
    options,
    placeholder = 'Select…',
    searchPlaceholder = 'Search…',
    emptyMessage = 'No results',
    className,
    size,
    active,
    disabled,
    onLockedClick,
    renderValue,
  } = props
  const [open, setOpen] = React.useState(false)
  const selected = props.multiple ? props.value : props.value ? [props.value] : []
  const byValue = React.useMemo(() => new Map(options.map((o) => [o.value, o])), [options])

  const groups = React.useMemo(() => {
    const map = new Map<string, ComboboxOption[]>()
    for (const o of options) {
      const key = o.group ?? ''
      map.set(key, [...(map.get(key) ?? []), o])
    }
    return [...map.entries()]
  }, [options])

  const choose = (option: ComboboxOption) => {
    if (option.locked) {
      onLockedClick?.(option)
      return
    }
    if (props.multiple) {
      const next = selected.includes(option.value)
        ? selected.filter((v) => v !== option.value)
        : [...selected, option.value]
      props.onValueChange(next)
    } else {
      props.onValueChange(option.value)
      setOpen(false)
    }
  }

  const summary = (() => {
    if (!selected.length) return <span className="truncate">{placeholder}</span>
    if (renderValue) return <span className="truncate">{renderValue(selected)}</span>
    if (!props.multiple) {
      const o = byValue.get(selected[0])
      return (
        <span className="flex min-w-0 items-center gap-2">
          <OptionIcon icon={o?.icon} />
          <span className="truncate">{o?.label ?? selected[0]}</span>
        </span>
      )
    }
    const first = byValue.get(selected[0])
    return (
      <span className="flex min-w-0 items-center gap-2">
        <OptionIcon icon={first?.icon} />
        <span className="truncate">{first?.label ?? selected[0]}</span>
        {selected.length > 1 && <Badge size="sm">+{selected.length - 1}</Badge>}
      </span>
    )
  })()

  return (
    /*
     * Modal, like Select: inside a Dialog the list is portalled outside the dialog, and the dialog's
     * scroll lock would otherwise swallow the wheel over it, so a long list (countries) could not scroll.
     */
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          className={cn(fieldShell({ size, active, trigger: true }), className)}
        >
          {summary}
          <ChevronDownIcon className="opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-60 p-0">
        <Command>
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{emptyMessage}</CommandEmpty>
            {groups.map(([group, items]) => (
              <CommandGroup key={group || '_'} heading={group || undefined}>
                {items.map((o) => {
                  const isSelected = selected.includes(o.value)
                  const row = (
                    <CommandItem
                      key={o.value}
                      kind="option"
                      value={`${o.label} ${o.value}`}
                      keywords={o.keywords}
                      onSelect={() => choose(o)}
                      className={cn(o.locked && 'text-muted-foreground')}
                    >
                      <OptionIcon icon={o.icon} />
                      {o.content ?? <span className="truncate">{o.label}</span>}
                      <span className={optionIndicator}>
                        {o.locked ? (
                          <LockClosedIcon className="text-muted-foreground!" />
                        ) : isSelected ? (
                          <CheckIcon />
                        ) : null}
                      </span>
                    </CommandItem>
                  )
                  return o.locked && o.lockedReason ? (
                    <Tooltip key={o.value}>
                      <TooltipTrigger asChild>{row}</TooltipTrigger>
                      <TooltipContent side="right">{o.lockedReason}</TooltipContent>
                    </Tooltip>
                  ) : (
                    row
                  )
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
