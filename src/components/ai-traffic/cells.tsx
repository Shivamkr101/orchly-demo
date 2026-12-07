'use client'

/** Shared cell bits for the AI-traffic DataTables. */
import React from 'react'
import { Delta } from '@/components/ui/delta'
import { InfoTip } from '@/components/ui/info-tip'

/** % change vs the previous period. Renders nothing for no change. */
export const ChangePill: React.FC<{ v?: number; lowerIsBetter?: boolean; className?: string }> = ({ v, lowerIsBetter, className }) => <Delta value={v} lowerIsBetter={lowerIsBetter} suffix="%" decimals={2} className={className} />

/**
 * Column header for the AI-traffic tables.
 *
 * `hint` is optional but should be filled in for any column naming an AI-traffic concept: "bot
 * visit", "human visit" and the platform names mean nothing to a customer seeing them first time.
 */
export const textHeader = (label: string, hint?: string) =>
  function TextHeader() {
    return (
      <span className="inline-flex items-center gap-1.5">
        {label}
        {hint ? <InfoTip>{hint}</InfoTip> : null}
      </span>
    )
  }
