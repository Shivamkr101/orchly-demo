import * as React from 'react'
import { cn } from '@/lib/utils'

/*
 * The website's duotone shape icons (Orchly-website src/components/bullet-icons.ts), drawn for us
 * rather than taken from an icon library: each is a light shape, a deeper second shape and one crisp
 * detail in ink, on a 40px grid. Use them where a card or list leads with an icon and should feel
 * like the brand, not like a toolbar (the skills library, grid templates).
 *
 *   <ShapeIcon name="gauge" tone="lilac" />
 *
 * The three tones are the website's (--shape-<tone>-a/b/c in brand.css). Keep the shapes in step
 * with the website's file when it changes. The markup is fixed strings from this file, never input.
 */

const SHAPES = {
  // AI engines, tracked daily: an answer window with a sparkle
  sparkles: '<rect x="4" y="7" width="32" height="27" rx="6" fill="var(--ia)"/><path d="M10 7h20a6 6 0 0 1 6 6v3H4v-3a6 6 0 0 1 6-6z" fill="var(--ib)"/><path d="M20 19l1.8 4.7 4.7 1.8-4.7 1.8L20 32l-1.8-4.7-4.7-1.8 4.7-1.8z" fill="var(--ic)"/>',
  // visibility, sentiment, position
  gauge: '<path d="M4 31a16 16 0 0 1 32 0z" fill="var(--ia)"/><path d="M4 31a16 16 0 0 1 8-13.9L20 31z" fill="var(--ib)"/><path d="M20 31l7.5-10" stroke="var(--ic)" stroke-width="2.8" stroke-linecap="round"/><circle cx="20" cy="31" r="3.2" fill="var(--ic)"/>',
  // competing brands
  users: '<circle cx="26.5" cy="13" r="6" fill="var(--ib)"/><path d="M16.5 34c.8-6 4.6-9.5 10-9.5S35.7 28 36.5 34z" fill="var(--ib)"/><circle cx="14.5" cy="15" r="6.5" fill="var(--ia)"/><path d="M3.5 35c.9-6.6 5-10 11-10s10.1 3.4 11 10z" fill="var(--ia)"/><circle cx="33" cy="7" r="4" fill="var(--ic)"/>',
  // share of voice
  bars: '<rect x="5" y="20" width="7.5" height="15" rx="2.5" fill="var(--ia)"/><rect x="16.25" y="12" width="7.5" height="23" rx="2.5" fill="var(--ib)"/><rect x="27.5" y="5" width="7.5" height="30" rx="2.5" fill="var(--ic)"/>',
  // cited sources, missing pages
  fileSearch: '<path d="M9 4h13l8 8v21a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z" fill="var(--ia)"/><path d="M22 4l8 8h-5.5a2.5 2.5 0 0 1-2.5-2.5z" fill="var(--ib)"/><circle cx="25" cy="26" r="6" fill="var(--ib)" stroke="var(--ic)" stroke-width="2.6"/><path d="M29.5 30.5L35 36" stroke="var(--ic)" stroke-width="3" stroke-linecap="round"/>',
  // ranked by impact
  ranked: '<rect x="4" y="5" width="30" height="8" rx="4" fill="var(--ic)"/><rect x="4" y="16" width="22" height="8" rx="4" fill="var(--ib)"/><rect x="4" y="27" width="14" height="8" rx="4" fill="var(--ia)"/>',
  // agents write and publish
  pen: '<rect x="4" y="5" width="23" height="30" rx="4" fill="var(--ia)"/><path d="M9 12.5h13M9 18h13M9 23.5h8" stroke="var(--ib)" stroke-width="2.4" stroke-linecap="round"/><path d="M33.5 9.5l3 3L24 25l-4.6 1.2 1.2-4.6z" fill="var(--ic)"/>',
  // brand voice
  voice: '<circle cx="31" cy="10" r="6" fill="var(--ib)"/><path d="M7 7h20a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4H17l-7.5 6.5V27H7a4 4 0 0 1-4-4V11a4 4 0 0 1 4-4z" fill="var(--ia)"/><path d="M9.5 14h13M9.5 19.5h8" stroke="var(--ic)" stroke-width="2.4" stroke-linecap="round"/>',
  // before and after
  trend: '<rect x="3" y="5" width="34" height="30" rx="6" fill="var(--ia)"/><path d="M8 28l8-8 5 4 11-12v18H8z" fill="var(--ib)"/><path d="M8 28l8-8 5 4 11-12" fill="none" stroke="var(--ic)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  // points gained per fix
  target: '<circle cx="19" cy="21" r="15" fill="var(--ia)"/><circle cx="19" cy="21" r="9" fill="var(--ib)"/><circle cx="19" cy="21" r="3.5" fill="var(--ic)"/><path d="M19 21L33 7M28 6.5h5.5V12" fill="none" stroke="var(--ic)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  // MCP server
  server: '<rect x="4" y="5" width="32" height="13" rx="4" fill="var(--ia)"/><rect x="4" y="22" width="32" height="13" rx="4" fill="var(--ib)"/><circle cx="10.5" cy="11.5" r="2.2" fill="var(--ic)"/><circle cx="10.5" cy="28.5" r="2.2" fill="var(--ic)"/><path d="M17 11.5h13M17 28.5h13" stroke="var(--ic)" stroke-width="2.4" stroke-linecap="round"/>',
  // open source
  branch: '<path d="M12 10v20M12 23c0-8 16-5 16-13" fill="none" stroke="var(--ic)" stroke-width="3.2" stroke-linecap="round"/><circle cx="12" cy="8.5" r="6.5" fill="var(--ia)"/><circle cx="28" cy="9" r="6.5" fill="var(--ib)"/><circle cx="12" cy="31.5" r="6.5" fill="var(--ib)"/>',
  // API
  code: '<rect x="3" y="6" width="34" height="28" rx="6" fill="var(--ia)"/><path d="M22.5 12.5l-5 15" stroke="var(--ib)" stroke-width="2.8" stroke-linecap="round"/><path d="M14 14l-6 6 6 6M26 14l6 6-6 6" fill="none" stroke="var(--ic)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  // integrations
  plug: '<rect x="3" y="3" width="18" height="18" rx="5" fill="var(--ia)"/><rect x="19" y="19" width="18" height="18" rx="5" fill="var(--ib)"/><path d="M24.5 12h1.5a3.5 3.5 0 0 1 3.5 3.5V16M15.5 28H14a3.5 3.5 0 0 1-3.5-3.5V24" fill="none" stroke="var(--ic)" stroke-width="3" stroke-linecap="round"/>',
  // free tools
  tools: '<rect x="4" y="4" width="15" height="15" rx="4" fill="var(--ia)"/><rect x="21" y="4" width="15" height="15" rx="4" fill="var(--ib)"/><rect x="4" y="21" width="15" height="15" rx="4" fill="var(--ib)"/><path d="M28.5 22.5v12M22.5 28.5h12" stroke="var(--ic)" stroke-width="3" stroke-linecap="round"/>',
  // citations: two linked pills
  link: '<rect x="3" y="12" width="21" height="16" rx="8" fill="var(--ia)"/><rect x="16" y="12" width="21" height="16" rx="8" fill="var(--ib)"/><path d="M14 20h12" stroke="var(--ic)" stroke-width="3" stroke-linecap="round"/>',
  // locations
  globe: '<circle cx="20" cy="20" r="16" fill="var(--ia)"/><path d="M20 4c4.6 4.2 6.8 9.6 6.8 16S24.6 31.8 20 36c-4.6-4.2-6.8-9.6-6.8-16S15.4 8.2 20 4z" fill="var(--ib)"/><path d="M5.5 15h29M5.5 25h29" stroke="var(--ic)" stroke-width="2.6" stroke-linecap="round"/>',
  // sentiment
  smile: '<circle cx="20" cy="20" r="16" fill="var(--ia)"/><path d="M4 20h32a16 16 0 0 1-32 0z" fill="var(--ib)"/><circle cx="14" cy="14.5" r="2.4" fill="var(--ic)"/><circle cx="26" cy="14.5" r="2.4" fill="var(--ic)"/><path d="M13 25c3.8 4 10.2 4 14 0" fill="none" stroke="var(--ic)" stroke-width="3" stroke-linecap="round"/>',
  // fact check
  shield: '<path d="M20 3l14 5v11c0 9-6 15-14 18C12 34 6 28 6 19V8z" fill="var(--ia)"/><path d="M20 3l14 5v11c0 9-6 15-14 18z" fill="var(--ib)"/><path d="M13.5 20l4.5 4.5 8.5-9" fill="none" stroke="var(--ic)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
  // AI crawlers
  bot: '<rect x="5" y="11" width="30" height="24" rx="7" fill="var(--ia)"/><rect x="10" y="17" width="20" height="11" rx="5.5" fill="var(--ib)"/><circle cx="15.5" cy="22.5" r="2.2" fill="var(--ic)"/><circle cx="24.5" cy="22.5" r="2.2" fill="var(--ic)"/><path d="M20 11V7" stroke="var(--ic)" stroke-width="3" stroke-linecap="round"/><circle cx="20" cy="5" r="2.8" fill="var(--ic)"/>',
  // help callouts: good to know
  info: '<circle cx="20" cy="20" r="16" fill="var(--ia)"/><path d="M20 4a16 16 0 0 1 0 32z" fill="var(--ib)"/><circle cx="20" cy="12.5" r="2.6" fill="var(--ic)"/><path d="M20 18.5v10" stroke="var(--ic)" stroke-width="3.4" stroke-linecap="round"/>',
  // help callouts: tip
  bulb: '<path d="M20 3a12 12 0 0 0-7 21.8V29h14v-4.2A12 12 0 0 0 20 3z" fill="var(--ia)"/><path d="M20 3a12 12 0 0 1 7 21.8V29h-7z" fill="var(--ib)"/><rect x="13.5" y="31" width="13" height="5" rx="2.5" fill="var(--ic)"/><path d="M16.5 16.5l3.5 3.5 3.5-3.5" fill="none" stroke="var(--ic)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  // help callouts: heads up
  alert: '<path d="M17.4 5.5a3 3 0 0 1 5.2 0l13 22.5a3 3 0 0 1-2.6 4.5H7a3 3 0 0 1-2.6-4.5z" fill="var(--ia)"/><path d="M20 4l15.6 24a3 3 0 0 1-2.6 4.5H20z" fill="var(--ib)"/><path d="M20 13.5v8" stroke="var(--ic)" stroke-width="3.4" stroke-linecap="round"/><circle cx="20" cy="27" r="2.3" fill="var(--ic)"/>',
  // help callouts: done
  check: '<circle cx="20" cy="20" r="16" fill="var(--ia)"/><path d="M20 4a16 16 0 0 1 0 32z" fill="var(--ib)"/><path d="M13 20.5l5 5 9.5-10" fill="none" stroke="var(--ic)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>',
} satisfies Record<string, string>

export type ShapeName = keyof typeof SHAPES
export type ShapeTone = 'lilac' | 'rose' | 'sun'

const TONE_VARS: Record<ShapeTone, React.CSSProperties> = {
  lilac: { '--ia': 'var(--shape-lilac-a)', '--ib': 'var(--shape-lilac-b)', '--ic': 'var(--shape-lilac-c)' } as React.CSSProperties,
  rose: { '--ia': 'var(--shape-rose-a)', '--ib': 'var(--shape-rose-b)', '--ic': 'var(--shape-rose-c)' } as React.CSSProperties,
  sun: { '--ia': 'var(--shape-sun-a)', '--ib': 'var(--shape-sun-b)', '--ic': 'var(--shape-sun-c)' } as React.CSSProperties,
}

export function ShapeIcon({ name, tone = 'lilac', className }: { name: ShapeName; tone?: ShapeTone; className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      aria-hidden
      className={cn('size-9 shrink-0', className)}
      style={TONE_VARS[tone]}
      dangerouslySetInnerHTML={{ __html: SHAPES[name] }}
    />
  )
}
