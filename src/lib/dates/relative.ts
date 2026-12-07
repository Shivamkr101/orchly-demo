/**
 * How the product says WHEN something happened.
 *
 * Recent things are relative, because "3m ago" is the answer to "is this still running"; anything
 * older than a week is a date, because "23d ago" is not a date anybody can place. Timestamps like
 * "02/08/2026, 23:19:58" tell the reader the second a run finished, which nobody asked.
 */
export function timeAgo(iso: string | number | Date): string {
  const then = +new Date(iso);
  if (!Number.isFinite(then)) return '';
  const s = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  const date = new Date(then);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** The full stamp, for a hover title where the exact moment is worth having. */
export const exactTime = (iso: string | number | Date): string => {
  const d = new Date(iso);
  return Number.isFinite(+d) ? d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
};
