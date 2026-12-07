/*
 * The chart system: nothing outside this folder picks a series colour, builds a gradient or restyles a
 * tooltip (spec: docs/platform/ui-conventions.md). Colour follows a chart's STRUCTURE: several SERIES
 * take a slot each by identity, so switching one off never repaints the others; CATEGORIES on an axis
 * are all blue. Exceptions: status tones (`barColor`) and parts of ONE measure (sequentialColor).
 */
export { seriesColor, sequentialColor, OTHER_COLOR, SENTIMENT_COLORS } from '@/lib/theme/palette'
export * from './use-series-colors'
export * from './format'
export * from './theme'
export * from './cartesian'
export * from './metric-chart'
export * from './trend-card'
export * from './series-picker-chart'
export * from './entity-charts'
export * from './donut'
export * from './funnel-chart'
export * from './series-toggle'
export * from './chart-type-toggle'
export * from './radar'
export * from './scatter'
export * from './treemap'
