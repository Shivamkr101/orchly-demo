import type * as React from 'react'
import { CalendarIcon } from '@heroicons/react/24/outline'
import { SparklesIcon } from '@heroicons/react/24/solid'
import { Card } from '@/components/ui/card'
import { Delta } from '@/components/ui/delta'
import { Sweep } from '@/components/ui/sweep'
import { cn } from '@/lib/utils'

/*
 * The right panel of the sign-in and sign-up card: the promise, the AI platforms Orchly reads, then
 * a small screen on the brand surface (rose sweep, grain, fading grid). The screen sits in a black
 * bezel, like a laptop, and shows only the three things that matter: visibility over time, which sources
 * AI cites, and visibility per platform. It meets the panel's right and bottom edges,
 * like a laptop seen from its top-left corner.
 *
 * All data is invented for the illustration; no customer data is shown, and the brands are
 * fictional. Colours are the app's: --chart-* for series, --platform-* for each AI platform, and
 * Delta's greens for gains. Fills carry the brand grain, as on the website's product mocks.
 */

// Data

const PLATFORM_LOGOS = [
  { name: 'ChatGPT', src: '/provider-logos/openai.png' },
  { name: 'Gemini', src: '/provider-logos/gemini.png' },
  { name: 'Claude', src: '/provider-logos/anthropic.png' },
  { name: 'Perplexity', src: '/provider-logos/perplexity.png' },
  { name: 'Google AI Overviews', src: '/provider-logos/google.png' },
  { name: 'Copilot', src: '/provider-logos/copilot.png' },
  { name: 'Grok', src: '/provider-logos/grok logo.webp' },
]

/* Visibility per platform, in the platform's own colour. */
const PLATFORMS = [
  { name: 'ChatGPT', logo: '/provider-logos/openai.png', share: 46, color: 'var(--platform-chatgpt)' },
  { name: 'Claude', logo: '/provider-logos/anthropic.png', share: 42, color: 'var(--platform-claude)' },
  { name: 'Gemini', logo: '/provider-logos/gemini.png', share: 39, color: 'var(--platform-gemini)' },
  { name: 'Perplexity', logo: '/provider-logos/perplexity.png', share: 35, color: 'var(--platform-perplexity)' },
  { name: 'AI Overviews', logo: '/provider-logos/google.png', share: 31, color: 'var(--platform-google-ai-overview)' },
  { name: 'Copilot', logo: '/provider-logos/copilot.png', share: 27, color: 'var(--platform-copilot)' },
]

/* Where AI answers' citations point: the user's own site (green) against the other sources. */
const CITATIONS: { name: string; share: number; color: string; icon?: React.ReactNode }[] = [
  { name: 'Your site', share: 34, color: 'var(--chart-8)', icon: <Tile className="bg-chart-8">H</Tile> },
  { name: 'Reddit', share: 24, color: 'var(--chart-7)', icon: <img src="/provider-logos/reddit.svg" alt="" className="size-3.5 shrink-0" /> },
  { name: 'TechCrunch', share: 18, color: 'var(--chart-4)', icon: <Tile className="bg-[#0a9e01] text-[7px]">TC</Tile> },
  { name: 'Others', share: 24, color: 'var(--track)' },
]

/* A source's mark when there is no logo file: letters on a small square. */
function Tile({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <span className={cn('flex size-3.5 shrink-0 items-center justify-center rounded-xs text-[8px] font-semibold text-white', className)}>
      {children}
    </span>
  )
}

/* Thirty days, %: a slow climb with day-to-day noise. */
const VISIBILITY = [22.4, 23.1, 22.6, 24.0, 25.2, 24.5, 24.9, 26.8, 26.1, 27.6, 26.9, 28.7, 29.8, 29.1, 29.6, 31.4, 30.7, 32.3, 33.6, 32.8, 33.9, 35.6, 34.9, 36.4, 37.8, 37.0, 38.2, 40.1, 39.6, 41.3]
const SHARE = [11.2, 11.6, 11.3, 12.0, 12.4, 12.1, 12.6, 13.3, 13.0, 13.8, 13.4, 14.1, 14.7, 14.3, 14.6, 15.4, 15.0, 15.8, 16.3, 15.9, 16.4, 17.1, 16.8, 17.3, 17.9, 17.5, 17.9, 18.8, 18.4, 18.6]

const GRAIN = "url('/patterns/grain.png') 0 0 / 100px 100px repeat"

// Panel

export function AuthShowcase() {
  return (
    <Sweep className="flex h-full flex-col">
      <div className="flex flex-col gap-3 px-9 pt-9">
        <p className="heading-surface flex items-center gap-2 whitespace-nowrap">
          Grow your visibility in
          <PlatformStack />
        </p>
        <p className="text-sm text-foreground-secondary">
          See how every AI assistant talks about your brand, and let agents act on it.
        </p>
      </div>

      <div className="relative mt-6 min-h-0 flex-1 overflow-hidden" aria-hidden inert>
        <Screen className="absolute inset-y-0 right-0 left-9" />
      </div>
    </Sweep>
  )
}

/* The platforms' logos, bare, on the heading's line right after its last word. */
function PlatformStack() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      {PLATFORM_LOGOS.map((p) => (
        <img key={p.name} src={p.src} alt={p.name} title={p.name} className="size-5 shrink-0 object-contain" />
      ))}
    </span>
  )
}

/* A black bezel around a white page holding the three cards. */
function Screen({ className }: { className?: string }) {
  return (
    <div className={cn('flex flex-col rounded-tl-2xl bg-inverse p-2 pr-0 pb-0 shadow-dialog', className)}>
      <div className="flex flex-1 flex-col gap-3 rounded-tl-lg bg-background p-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs text-foreground">
            <SparklesIcon className="size-3.5 text-foreground-secondary" />
            AI Visibility
          </span>
          <span className="flex items-center gap-1.5 text-xs text-foreground-secondary">
            <CalendarIcon className="size-3.5" />
            Last 30 days
          </span>
        </div>

        <Card className="flex flex-col gap-3 p-3">
          <div className="flex gap-6">
            <Stat color="var(--chart-1)" label="Visibility Score" value="41.3%" change={8.4} />
            <Stat color="var(--chart-2)" label="Share of Voice" value="18.6%" change={4.2} />
          </div>
          <TrendChart className="h-16" />
        </Card>

        <div className="grid grid-cols-[9.5rem_minmax(0,1fr)] gap-3">
          <Card className="flex flex-col gap-2 p-3">
            <p className="text-xs font-medium text-foreground">Citations</p>
            <CitationDonut />
          </Card>
          <Card className="flex flex-col gap-2 p-3">
            <p className="text-xs font-medium text-foreground">Visibility by platform</p>
            <PlatformBars />
          </Card>
        </div>
      </div>
    </div>
  )
}

/* A headline figure with its series colour, as MetricChart's stat tiles show it. */
function Stat({ color, label, value, change }: { color: string; label: string; value: string; change: number }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="flex items-center gap-1.5 text-xs text-foreground-secondary">
        <i className="size-2.5 rounded-xs" style={{ background: color }} />
        {label}
      </span>
      <span className="flex items-baseline gap-2">
        <span className="text-xl font-semibold tracking-tight text-foreground tabular-nums">{value}</span>
        <Delta value={change} suffix="%" decimals={1} />
      </span>
    </div>
  )
}

/* Two smoothed series as areas, like the app's area chart. */
function TrendChart({ className }: { className?: string }) {
  const W = 600, H = 120, MAX = 45
  const vis = curve(VISIBILITY, W, H, MAX)
  const sov = curve(SHARE, W, H, MAX)
  return (
    <div className={cn('relative', className)}>
      {[0, 1, 2, 3].map((i) => (
        <i key={i} className="absolute inset-x-0 border-t border-dashed border-border" style={{ top: `${(i / 3) * 100}%` }} />
      ))}
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
        <defs>
          <linearGradient id="showcase-vis" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.2" />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="showcase-sov" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-2)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--chart-2)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={vis.area} fill="url(#showcase-vis)" />
        <path d={sov.area} fill="url(#showcase-sov)" />
        <path d={vis.line} fill="none" stroke="var(--chart-1)" strokeWidth="1.75" vectorEffect="non-scaling-stroke" />
        <path d={sov.line} fill="none" stroke="var(--chart-2)" strokeWidth="1.75" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  )
}

/* Catmull-Rom through the points as cubic beziers: Recharts' monotone look. */
function curve(values: number[], W: number, H: number, max: number) {
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - (v / max) * H] as const)
  let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += ` C ${c1[0].toFixed(1)} ${c1[1].toFixed(1)}, ${c2[0].toFixed(1)} ${c2[1].toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`
  }
  return { line: d, area: `${d} L ${W} ${H} L 0 ${H} Z` }
}

/* Citation share as a ring, the user's own site in green, its gain under the figure. */
function CitationDonut() {
  const R = 40, C = 2 * Math.PI * R, GAP = 2
  let start = 0
  const arcs = CITATIONS.map((v) => {
    const len = (v.share / 100) * C
    const arc = { ...v, dash: `${Math.max(len - GAP, 0)} ${C}`, offset: -start }
    start += len
    return arc
  })
  return (
    <div className="flex flex-col items-center gap-2.5">
      <div className="relative size-24">
        <svg viewBox="0 0 100 100" className="size-full -rotate-90">
          {arcs.map((a) => (
            <circle key={a.name} cx="50" cy="50" r={R} fill="none" stroke={a.color} strokeWidth="14" strokeDasharray={a.dash} strokeDashoffset={a.offset} />
          ))}
        </svg>
        <span
          className="absolute inset-0 rounded-full opacity-80 mix-blend-soft-light"
          style={{ background: GRAIN, mask: 'radial-gradient(circle, transparent 46%, #000 47%, #000 70%, transparent 71%)' }}
        />
        <span className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-base font-semibold tracking-tight text-foreground tabular-nums">{CITATIONS[0].share}%</span>
          <Delta value={7.2} suffix="%" decimals={1} />
        </span>
      </div>
      <div className="flex w-full flex-col gap-1.5">
        {CITATIONS.slice(0, 3).map((v) => (
          <span key={v.name} className="flex items-center gap-2 text-xs text-foreground">
            {v.icon}
            <span className="truncate">{v.name}</span>
            <span className="ml-auto tabular-nums">{v.share}%</span>
          </span>
        ))}
      </div>
    </div>
  )
}

/* One row per platform: its logo, then a thick bar in its colour (near-square ends, grain over the
   fill), then the figure. */
function PlatformBars() {
  return (
    <div className="flex flex-col gap-3.5">
      {PLATFORMS.map((p) => (
        <div key={p.name} title={p.name} className="flex items-center gap-2.5 text-xs text-foreground">
          <img src={p.logo} alt={p.name} className="size-4 shrink-0 object-contain" />
          <span className="h-3.5 flex-1 overflow-hidden rounded-xs bg-subtle">
            <span className="relative block h-full rounded-xs" style={{ width: `${p.share * 2}%`, background: p.color }}>
              <span className="absolute inset-0 opacity-85 mix-blend-soft-light" style={{ background: GRAIN }} />
            </span>
          </span>
          <span className="w-8 text-right font-medium tabular-nums">{p.share}%</span>
        </div>
      ))}
    </div>
  )
}
