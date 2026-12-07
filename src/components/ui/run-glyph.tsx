import { PlayIcon } from '@heroicons/react/24/outline'

import { cn } from '@/lib/utils'

/*
 * The play glyph on every control where Orchly does the work: Run an agent, Enrich a value. Filled
 * brand pink, so the action reads as ours in a row of neutral values, while blue stays for links.
 * The one definition; tables, backlinks and anything else that runs or enriches use this.
 */
export const RUN_GLYPH = 'fill-brand text-brand'

export function RunGlyph({ className }: { className?: string }) {
  return <PlayIcon className={cn(RUN_GLYPH, className)} />
}
