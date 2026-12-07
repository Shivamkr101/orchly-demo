import { cn } from '@/lib/utils'

/**
 * Change against the previous period, as plain coloured text: green when the move is good, red when
 * it is not, with the sign carrying the direction (no arrow, no chip). One definition so every
 * table and stat reads the same, and so a dense table stays quiet: tinted tags on every row turn a
 * column into confetti, while text keeps the number the loudest thing in the cell.
 *
 * The two colours are --delta-up and --delta-down (theme.css), which exist for this and nothing
 * else, so the shade every change in the product is drawn in is one pair of lines.
 *
 * Tabular numbers line columns up, and nothing renders when there is no change, which keeps a quiet
 * row quiet. `lowerIsBetter` flips the colour for metrics where down is progress, such as a rank
 * position. `showFlat` prints a muted "0%" where a missing value would read as "not measured".
 */
export function Delta({
  value,
  lowerIsBetter = false,
  suffix = '',
  decimals,
  showFlat = false,
  className,
}: {
  value?: number | null
  lowerIsBetter?: boolean
  suffix?: string
  decimals?: number
  showFlat?: boolean
  className?: string
}) {
  if (value == null) return null
  const flat = decimals === undefined ? value === 0 : Number(Math.abs(value).toFixed(decimals)) === 0
  if (flat) {
    return showFlat ? <span className={cn('text-xs tabular-nums text-muted-foreground', className)}>0{suffix}</span> : null
  }
  const good = lowerIsBetter ? value < 0 : value > 0
  const magnitude = decimals === undefined ? Math.abs(value) : Math.abs(value).toFixed(decimals)
  return (
    <span className={cn('text-xs font-ui tabular-nums', good ? 'text-delta-up' : 'text-delta-down', className)}>
      {value > 0 ? '+' : '-'}
      {magnitude}
      {suffix}
    </span>
  )
}
