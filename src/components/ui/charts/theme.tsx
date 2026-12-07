"use client"

import * as React from "react"
import { ResponsiveContainer, Tooltip } from "recharts"

import { cn } from "@/lib/utils"
import { popoverSurface } from "@/components/ui/menu-styles"
import { registerWidgetData } from "@/components/ui/widget-data"
import { formatValue, type Formatter } from "./format"

/*
 * The chart theme: one look for every Recharts chart in the app.
 *
 *   grid     horizontal hairlines only, in --chart-grid; no vertical lines
 *   axes     no axis or tick lines; tick labels 12/16 in the muted colour
 *   marks    lines 2px, bar data-ends rounded 4px, a 2px surface gap between bars
 *   tooltip  the popover surface, a swatch per series, formatted values
 *   colour   seriesColor / sequentialColor / emphasisColor from lib/theme/palette, never picked by hand
 *
 * The primitives in this folder (AreaChart, LineChart, BarChart, MetricChart, Donut...) apply all of
 * this. Reach for these pieces directly only for a form the primitives do not draw (a scatter).
 */

/** The `data` rows of the recharts chart inside, so a picked chart hands the agent its series. */
function chartRows(node: React.ReactNode, depth = 0): unknown[] | undefined {
  if (depth > 3) return undefined
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement(child)) continue
    const props = child.props as { data?: unknown; children?: React.ReactNode }
    if (Array.isArray(props.data)) return props.data
    const inner = chartRows(props.children, depth + 1)
    if (inner) return inner
  }
  return undefined
}

export const chartGridProps = { vertical: false, stroke: 'var(--chart-grid)' } as const
export const chartAxisProps = { tickLine: false, axisLine: false, tickMargin: 8 } as const

/* The same theme as props, for labels recharts styles inline. */
export const chartTick = { fontSize: 12, fill: 'var(--muted-foreground)' } as const
/** The value printed at a bar's end (LabelList `style`). */
export const chartBarLabel = { fontSize: 12, fill: 'var(--foreground-secondary)', fontWeight: 'var(--weight-emphasis)' } as const
/** The hover cursor over a bar. */
export const chartBarCursor = { fill: 'var(--selected)' } as const
/** The hover cursor over a line or area. */
export const chartLineCursor = { stroke: 'var(--border-emphasis)' } as const

/** Mark specs every primitive uses. */
export const CHART_MARKS = {
  strokeWidth: 2,
  barRadius: 4,
  maxBarSize: 40,
  barGap: 2,
} as const

/** Standard plot heights, so charts side by side line up. */
export const CHART_HEIGHT = {
  xs: 'h-40',
  sm: 'h-60',
  md: 'h-75',
  lg: 'h-87.5',
} as const
export type ChartHeight = keyof typeof CHART_HEIGHT

/** "Hubspot CR…" for a category label that would not fit under its bar. */
export const shortLabel = (name: string, max = 10) => (name.length > max ? `${name.slice(0, max)}…` : name)

/** The surface of a custom recharts tooltip: the same popover surface ChartTooltipContent uses. */
export function ChartTooltipFrame({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn(popoverSurface, "min-w-32 rounded-lg px-2.5 py-2 text-xs", className)}>{children}</div>
}

/** One row of a tooltip: swatch (or icon), name, value. */
export function ChartTooltipRow({
  color, icon, label, value, dashed,
}: { color?: string; icon?: React.ReactNode; label: React.ReactNode; value: React.ReactNode; dashed?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      {icon ?? (color && (
        dashed
          ? <span className="w-2.5 shrink-0 border-t-2 border-dashed" style={{ borderColor: color }} />
          : <span className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: color }} />
      ))}
      <span className="min-w-0 flex-1 truncate text-foreground-secondary">{label}</span>
      <span className="font-medium tabular-nums text-foreground">{value}</span>
    </div>
  )
}

/** A chart's key: a swatch per series, its label, and optionally its value and share. */
export function ChartLegend({
  items, className,
}: {
  items: { key?: string; label: React.ReactNode; color: string; value?: React.ReactNode; share?: number; dashed?: boolean }[]
  className?: string
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1.5", className)}>
      {items.map((item, i) => (
        <span key={item.key ?? i} className="flex items-center gap-1.5 text-xs">
          {item.dashed
            ? <span className="w-3 shrink-0 border-t-2 border-dashed" style={{ borderColor: item.color }} />
            : <span className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: item.color }} />}
          <span className="text-foreground-secondary">{item.label}</span>
          {item.value != null && <span className="font-medium text-foreground tabular-nums">{item.value}</span>}
          {item.share != null && <span className="text-muted-foreground tabular-nums">({item.share.toFixed(1)}%)</span>}
        </span>
      ))}
    </div>
  )
}

/** What recharts hands a custom axis tick. */
export interface AxisTickProps {
  x?: number | string
  y?: number | string
  payload?: { value?: unknown }
}

/**
 * An x-axis tick with a favicon over the (shortened) name, the own brand emphasised. `find` maps
 * the tick's label back to its row; `count` sizes the label to the number of bars.
 */
export function faviconAxisTick(
  find: (label: string) => { favicon?: string | null; isOwn?: boolean } | undefined,
  count: number,
) {
  const width = Math.min(80, Math.max(50, 400 / (count || 1)))
  const FaviconTick = ({ x, y, payload }: AxisTickProps) => {
    const label = String(payload?.value ?? '')
    const entry = find(label)
    return (
      <g transform={`translate(${x},${y})`}>
        <foreignObject x={-width / 2} y={4} width={width} height={55}>
          <div className="flex flex-col items-center gap-0.5">
            {entry?.favicon && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={entry.favicon} alt="" width={16} height={16} className="rounded-sm" onError={(e) => { e.currentTarget.src = '/provider-logos/default.svg' }} />
            )}
            <span
              className={cn("max-w-full truncate text-center text-xs leading-tight", entry?.isOwn ? "font-medium text-foreground" : "text-foreground-secondary")}
            >
              {label}
            </span>
          </div>
        </foreignObject>
      </g>
    )
  }
  return FaviconTick
}

const chartThemeClass = cn(
  '[&_.recharts-cartesian-grid_line]:stroke-(--chart-grid)',
  '[&_.recharts-cartesian-axis-line]:stroke-(--chart-axis)',
  '[&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-axis-tick_text]:text-xs',
  '[&_.recharts-polar-angle-axis-tick_text]:fill-muted-foreground [&_.recharts-polar-angle-axis-tick_text]:text-xs',
  '[&_.recharts-label]:fill-muted-foreground [&_.recharts-label]:text-xs',
  '[&_.recharts-curve.recharts-tooltip-cursor]:stroke-border-emphasis',
  '[&_.recharts-rectangle.recharts-tooltip-cursor]:fill-selected',
  '[&_.recharts-surface]:outline-hidden [&_.recharts-sector]:outline-hidden',
)

interface ChartConfig {
  [key: string]: {
    label?: React.ReactNode
    color?: string
  }
}

interface ChartContainerProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Series colours exposed as --color-<key>, for marks that reference them. */
  config?: ChartConfig
  /** What the chart shows, for screen readers. */
  label?: string
  children: React.ReactNode
}

/** The responsive, themed box every chart is drawn in. Size it with className. */
export const ChartContainer = React.forwardRef<HTMLDivElement, ChartContainerProps>(
  ({ children, config = {}, label, className, style, ...props }, ref) => {
    const el = React.useRef<HTMLDivElement | null>(null)
    const rows = React.useRef<unknown[] | undefined>(undefined)
    rows.current = chartRows(children)
    React.useEffect(() => registerWidgetData(el.current, () => rows.current), [])
    const setRef = React.useCallback((node: HTMLDivElement | null) => {
      el.current = node
      if (typeof ref === "function") ref(node)
      else if (ref) ref.current = node
    }, [ref])
    const seriesVars = Object.entries(config).reduce((acc, [key, value]) => {
      if (value.color) acc[`--color-${key}`] = value.color
      return acc
    }, {} as Record<string, string>)
    return (
      <div
        ref={setRef}
        // Pickable by the chat's "select from screen" (components/ui/widget-data.ts).
        data-agent-widget=""
        role={label ? "img" : undefined}
        aria-label={label}
        className={cn("w-full min-w-0 text-xs", chartThemeClass, className)}
        style={{ ...seriesVars, ...style } as React.CSSProperties}
        {...props}
      >
        <ResponsiveContainer width="100%" height="100%">
          {children as React.ReactElement}
        </ResponsiveContainer>
      </div>
    )
  }
)
ChartContainer.displayName = "ChartContainer"

/** Recharts' tooltip, for charts drawn outside the primitives. */
export const ChartTooltip = Tooltip

/** A donut slice's own colour, when its row carries one. */
const sliceColor = (row: object | undefined): string | undefined => {
  const color = (row as { color?: unknown } | undefined)?.color
  return typeof color === 'string' ? color : undefined
}

/** One series of a recharts tooltip payload. */
interface TooltipItem<P extends object = Record<string, unknown>> {
  value?: unknown
  name?: string | number
  color?: string
  dataKey?: string | number
  /** The plotted row (a donut slice carries its own `color`). */
  payload?: P
}

interface ChartTooltipContentProps<P extends object> {
  active?: boolean
  payload?: TooltipItem<P>[]
  label?: React.ReactNode
  hideLabel?: boolean
  hideIndicator?: boolean
  /** How values print. A function gets the recharts item too. */
  format?: Formatter
  // Method syntax on purpose: callers type `value` as the number they plotted.
  formatter?(value: unknown, name: string, item: TooltipItem<P>, index: number, payload: TooltipItem<P>[]): React.ReactNode
  labelFormatter?(label: React.ReactNode, payload: TooltipItem<P>[]): React.ReactNode
  className?: string
}

/** The standard tooltip body: a heading and one row per series. */
export function ChartTooltipContent<P extends object = Record<string, unknown>>({
  active, payload, label, hideLabel = false, hideIndicator = false, format, formatter, labelFormatter, className,
}: ChartTooltipContentProps<P>) {
  if (!active || !payload?.length) return null
  return (
    <ChartTooltipFrame className={className}>
      {!hideLabel && label != null && label !== '' && (
        <div className="mb-1.5 font-ui text-foreground">{labelFormatter ? labelFormatter(label, payload) : label}</div>
      )}
      <div className="grid gap-1.5">
        {payload.map((item, index) => (
          <ChartTooltipRow
            key={`${item.dataKey}-${index}`}
            color={hideIndicator ? undefined : item.color || sliceColor(item.payload)}
            label={item.name}
            value={formatter ? formatter(item.value, String(item.name ?? ''), item, index, payload) : formatValue(item.value, format)}
          />
        ))}
      </div>
    </ChartTooltipFrame>
  )
}
