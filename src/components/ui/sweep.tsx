import * as React from 'react'

import { cn } from '@/lib/utils'

/*
 * The brand surface from orchly.ai: a flat tone with a soft grain and a faint square grid fading
 * out from the top-right corner (styles/brand.css). For rare brand moments such as the sign-in
 * panel, an empty state, an upgrade card or a welcome panel; never behind dense UI.
 *
 *   <Sweep className="rounded-2xl p-8">…</Sweep>
 *   <Sweep color="lilac" strength={0.6}>…</Sweep>
 *   <Sweep tone="dark">…</Sweep>
 *
 * `color` is one of the website's three tones (rose, the brand, by default). `strength` scales the
 * grid (0 hides it, 0.6 is the softer card version). Everything else is tuned in brand.css.
 */
/* Written out in full, not built as `sweep-${color}`: Tailwind generates only the class names it
   finds whole in the source, so a built one never reaches the stylesheet and every tone fell back
   to rose. */
const TONE_CLASS = { rose: 'sweep-rose', lilac: 'sweep-lilac', sun: 'sweep-sun' } as const

export function Sweep({
  tone = 'light',
  color = 'rose',
  strength,
  className,
  style,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  tone?: 'light' | 'dark'
  color?: 'rose' | 'lilac' | 'sun'
  strength?: number
}) {
  return (
    <div
      className={cn('sweep', tone === 'dark' ? 'sweep-dark' : TONE_CLASS[color], className)}
      style={{
        ...(strength != null && { '--sweep-str': strength }),
        ...style,
      } as React.CSSProperties}
      {...props}
    />
  )
}
