'use client'

import React from 'react'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

export interface FAQItem {
  question: string
  answer: string | React.ReactNode
  icon?: React.ComponentType<{ className?: string }>
}

interface HelpDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: string
  description?: string
  faqs: FAQItem[]
  className?: string
}

/**
 * Renders a plain-text answer body. Exported so an answer that also needs custom markup (a row of
 * source logos, say) can pass a React node and still get the same paragraph and bullet treatment.
 *
 * Paragraphs as paragraphs, and runs of "- " or "• " lines as a real list with a dot marker. A
 * leading "Label:" is set in the text colour, which is what makes a scannable list out of six
 * similar-looking sentences.
 */
export function HelpText({ text }: { text: string }) {
  const blocks: { type: 'p' | 'ul'; lines: string[] }[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const bullet = /^([-•*])\s+/.exec(line)
    const type = bullet ? 'ul' : 'p'
    const content = bullet ? line.slice(bullet[0].length) : line
    const last = blocks[blocks.length - 1]
    if (last && last.type === type) last.lines.push(content)
    else blocks.push({ type, lines: [content] })
  }

  return (
    <div className="flex flex-col gap-3">
      {blocks.map((block, i) => block.type === 'p' ? (
        <p key={i}>{block.lines.join(' ')}</p>
      ) : (
        <ul key={i} className="flex flex-col gap-2">
          {block.lines.map((line, j) => {
            // "Label: rest" gets the label emphasised; anything else renders as-is.
            const split = /^([^:]{2,40}):\s+(.+)$/s.exec(line)
            return (
              <li key={j} className="flex gap-2.5">
                <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-border-emphasis" />
                <span className="flex-1">
                  {split ? <><span className="font-medium text-foreground">{split[1]}</span>{`: ${split[2]}`}</> : line}
                </span>
              </li>
            )
          })}
        </ul>
      ))}
    </div>
  )
}

/* The "How it works" drawer: a list of questions and answers in the standard right sheet. */
export function HelpDrawer({
  open,
  onOpenChange,
  title = 'How it works',
  description,
  faqs,
  className,
}: HelpDrawerProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="lg" className={className}>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          {description && <SheetDescription>{description}</SheetDescription>}
        </SheetHeader>

        <SheetBody>
          <div className="flex flex-col divide-y divide-border">
            {faqs.map((faq, index) => {
              const IconComponent = faq.icon
              return (
                <section key={index} className="flex flex-col gap-2 py-5 first:pt-0 last:pb-0">
                  <div className="flex items-start gap-3">
                    {IconComponent && <IconComponent className="mt-0.5 size-5 shrink-0 text-foreground-secondary" />}
                    <h3 className="flex-1 heading-section">{faq.question}</h3>
                  </div>
                  <div className={cn('text-sm text-foreground-secondary', IconComponent && 'ml-8')}>
                    {typeof faq.answer === 'string' ? <HelpText text={faq.answer} /> : faq.answer}
                  </div>
                </section>
              )
            })}
          </div>
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
