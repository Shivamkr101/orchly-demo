import * as React from 'react'

import { cn } from '@/lib/utils'

/*
 * Something Orchly's agent is telling you: a recommendation, a finding, a plan. The one surface for
 * agent-authored content outside the chat, so it always reads as the agent speaking and never as
 * a warning or a plain card.
 *
 *   <AgentNote label="recommends this">
 *     <p>You already rank 22 for this…</p>
 *   </AgentNote>
 *
 * The Orchly mark and the name in the brand gradient lead, `meta` (when it was said) sits on the
 * right, and the edge is the brand gradient (styles/brand.css). `pending` turns the edge slowly
 * while the agent is waiting on your decision, and stops once it is made.
 */
export function AgentNote({
  label,
  meta,
  pending,
  children,
  className,
}: {
  /** What the agent is doing, after its name: "recommends this", "found this". */
  label?: string
  /** Quiet context on the right, usually when the agent said it ("2 days ago"). */
  meta?: React.ReactNode
  pending?: boolean
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={cn('rounded-2xl border-gradient-brand p-5 shadow-control', pending && 'animate-border-spin', className)}>
      <header className="mb-3 flex items-center gap-2">
        <img src="/Orchly-icon.svg" alt="" aria-hidden className="size-5 shrink-0" />
        <span className="text-sm font-medium text-gradient-brand">Ask Orchly</span>
        {label && <span className="text-sm text-foreground-secondary">{label}</span>}
        {meta && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{meta}</span>}
      </header>
      {children}
    </section>
  )
}
