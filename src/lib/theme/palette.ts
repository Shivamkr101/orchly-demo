/**
 * The JavaScript side of the colour system: references to the CSS tokens in src/styles/theme.css,
 * for inline styles and SVG attributes. Every function returns a var(), so a token change reaches the
 * charts with no edit here. Free of React: server paths import it (Inngest, via lifecycle-emails).
 */

/** The eight categorical slots, blue first. */
const SERIES = Array.from({ length: 8 }, (_, i) => `var(--chart-${i + 1})`);

/** The folded tail: "Others", the long tail past 16 series, context bars. */
export const OTHER_COLOR = 'var(--chart-other)';

/** How many distinct series colours exist before the tail folds into Other. */
const MAX_SERIES = 16;

/**
 * The colour of the i-th slot (0-based), in fixed order and never cycled: 1-8 are the solid slots,
 * 9-16 are tints of them, anything past that is Other grey.
 *
 * The slot is the series' IDENTITY, never its position in what happens to be on screen: its index in
 * the chart's full list of series, or a slot it keeps for as long as it is plotted (useSeriesColors).
 * Colouring by the index of a filtered or selected array repaints the survivors when something else
 * is switched off, and then nobody can remember what a colour means.
 */
export function seriesColor(i: number): string {
  if (i < 0) return SERIES[0];
  if (i < 8) return SERIES[i];
  if (i < MAX_SERIES) return `color-mix(in oklab, ${SERIES[i - 8]} 60%, var(--background))`;
  return OTHER_COLOR;
}

/**
 * The i-th step (0-based) of n on the blue ramp, darkest first. For one measure split into parts
 * (shares of a whole, ordinal buckets such as first/second/third card), where hue would claim the
 * parts are different measures.
 */
export function sequentialColor(i: number, n: number): string {
  if (n <= 1 || i <= 0) return 'var(--chart-seq-1)';
  const strength = Math.round(100 - (Math.min(i, n - 1) / (n - 1)) * 75);
  return `color-mix(in oklab, var(--chart-1) ${strength}%, var(--background))`;
}

/**
 * The colour of one series by its key, from the chart's full list of series. The first key is blue,
 * and a key keeps its colour however many of the others are plotted.
 */
export function seriesColorFor(key: string, allKeys: readonly string[]): string {
  const i = allKeys.indexOf(key);
  return seriesColor(i < 0 ? allKeys.length : i);
}

/**
 * A ranking of one measure (brands by visibility): the subject in blue, everything else in the
 * context grey, so the colour answers "where are we" instead of double-encoding length as hue.
 */
export const emphasisColor = (isSubject?: boolean): string => (isSubject ? SERIES[0] : OTHER_COLOR);

/** Sentiment series: the tone palette's solid green and red, neutral in the muted grey. */
export const SENTIMENT_COLORS = {
  positive: 'var(--tone-green-solid)',
  neutral: 'var(--muted-foreground)',
  negative: 'var(--tone-red-solid)',
} as const;

/**
 * The one place a literal hex is legitimate: HTML email.
 *
 * Email clients do not support CSS custom properties — Outlook does not, Gmail strips them — so a
 * transactional email physically cannot reference the tokens. These are the email brand values;
 * they are not the app tokens.
 *
 * Nothing that renders in the APP may import this.
 */
export const EMAIL_PALETTE = {
  brand: '#F868D5',
  brandVivid: '#F74ECD',
  brandDark: '#C22E9C',
  brandDeep: '#B4257F',
  brandWash: '#FDF2F9',
  ink: '#000000',
  inkBody: '#333333',
  inkMuted: '#999999',
  inkBorder: '#E0E0E0',
  surface: '#FFFFFF',
} as const;
