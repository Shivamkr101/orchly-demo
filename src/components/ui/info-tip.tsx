'use client'
import { InformationCircleIcon } from '@heroicons/react/24/outline'

import * as React from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/*
 * The (i) beside a title, a label or a column header, explaining what it measures. One shape
 * everywhere: an optional bold title, the explanation, then an optional formula and a quieter note.
 *
 *   <InfoTip title="Visibility" formula="mentions / responses">How often you appear.</InfoTip>
 *
 * A bare glyph rather than an icon button, so it also fits inside tags and table headers. Clicks
 * and pointer-downs stop here: reading the hint never toggles a tile, sorts a column or starts a drag.
 * It opens on hover or keyboard focus, never on focus a script moved there (a dialog's autofocus).
 */
export interface InfoTipProps {
  title?: React.ReactNode
  children?: React.ReactNode
  formula?: React.ReactNode
  /** The heading over `formula`: "Formula" unless it is a scale or a note. */
  formulaLabel?: string
  note?: React.ReactNode
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  /** Accessible name; defaults to "More info". */
  label?: string
}

export function InfoTip({ title, children, formula, formulaLabel = 'Formula', note, side, align, label }: InfoTipProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label ?? 'More info'}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          // Radix opens a tooltip on any focus. A dialog's autofocus can land here when the (i) is
          // its first focusable element, which popped the hint open on its own. Only keyboard focus
          // (:focus-visible) opens it; preventing default skips Radix's own focus handler.
          onFocus={(e) => { if (!e.currentTarget.matches(':focus-visible')) e.preventDefault() }}
          className="inline-flex shrink-0 text-muted-foreground transition-colors hover:text-foreground-secondary"
        >
          <InformationCircleIcon className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side={side} align={align}>
        {title && <div className="mb-1 font-medium">{title}</div>}
        {children}
        {formula && (
          <div className="mt-1.5 border-t border-border-inverse pt-1.5">
            <div className="font-medium">{formulaLabel}:</div>
            <div>{formula}</div>
          </div>
        )}
        {note && <div className="mt-1.5 text-inverse-foreground/70">{note}</div>}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * An `info` slot's value as an (i): an <InfoTip> passes through as is (for a formula or a note),
 * anything else becomes the body of one titled `title`.
 */
export function infoTip(info: React.ReactNode, title?: React.ReactNode): React.ReactNode {
  if (info == null || info === false || info === '') return null
  if (React.isValidElement(info) && info.type === InfoTip) return info
  return <InfoTip title={title}>{info}</InfoTip>
}
