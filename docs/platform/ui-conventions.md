# UI Conventions

Orchly's interface follows an Attio-style design system: light only (no dark mode), near-black primary (`--primary: #0f0f10` in `src/styles/theme.css`), pink brand accent (`--brand`), neutral outline icons, colour carried by chips and status tones rather than by icons or surfaces, short hints, and one shared component for each recurring pattern (tables, empty states, skeletons, dialogs, confirmations, inputs, markdown, charts). `npm run lint:design` enforces most of it.

## Where it lives

| Piece | Path |
|---|---|
| Tokens | `src/styles/theme.css` (colour, tone, chart and radius tokens), `brand.css`, `base.css`, `motion.css`, `editor.css`; `src/app/globals.css` |
| Shared components | `src/components/ui/` |
| Design lint | `scripts/lint-design.mjs` (`npm run lint:design [-- paths]`); this doc is the spec it cites |

Stack: Tailwind CSS 4, Radix-based primitives, `@heroicons/react` (24/outline) for icons, TanStack Table, Recharts 3.

## Rules

- **Tokens, not raw colours.** Use theme tokens and `tone-*` classes; no raw Tailwind palette classes (text-gray-500), no bg-white or text-black, no hex or arbitrary pixel values. Lint rules: `palette`, `plain`, `hex`, `px`, `legacy`.
- **Neutral icons, chips carry colour.** Icons are outline heroicons in the muted foreground. Meaning (status, risk, sentiment) goes on a `Badge` with a `tone` (`src/components/ui/badge.tsx`: `variant` `default`, `outline`, `solid`, `inverse`).
- **Terse hints.** One short line under a field (`Field` `hint`), longer reasoning behind the `info` (i) tooltip. No em dashes in UI copy (lint rule `dash`).
- **Headings by role.** Use `heading-page`, `heading-section`, `heading-group` (or `CardTitle`, `SectionHeader`), never a self-sized `h1`-`h3` (rule `heading`).
- **Do not restyle shared controls.** A `className` that restates height, padding, radius, border, background, shadow or font on a shared control fails rule `override` (components inside `src/components/ui` are exempt).
- **No blur.** Overlays dim with the scrim token; surfaces are solid (rule `blur`). Use `Checkbox`, never a native checkbox (rule `checkbox`).
- Opt out of a lint rule on one line only, with a reason: // design-lint-ignore RULE REASON.

## Shared components (use these, do not rebuild)

| Need | Component |
|---|---|
| Any data table | `DataTable` (`src/components/ui/data-table/`): TanStack Table, shared styling, client or server sorting and pagination, drag-to-reorder and show/hide columns (dnd-kit), pinned first column, export (`export.tsx`), shared cells (`cells.tsx`) |
| Nothing to show | `EmptyState` (`src/components/ui/empty-state/`): variants `feature`, `section`, `table` (pass `filtered` when a filter caused it), `waiting`, `blocked`, plus `FeatureLock`, `SetupCard` / `SetupGate` (`src/components/setup/SetupGate.tsx`) and `PreviewBackdrop` for features not yet set up |
| Loading | `Skeleton` (`skeleton.tsx`, size it like the real content), `RouteSkeleton` (`route-skeleton.tsx`: `page`, `board`, `inbox`, `chat`) for every `loading.tsx` |
| Modal | `Dialog` / `Sheet` / `AlertDialog` over `panel.tsx` anatomy: the frame owns padding (20px surface padding, 20px between header, body and footer); use `DialogHeader`, `DialogBody`, `DialogFooter` and add no padding of your own |
| Confirm before delete | `useConfirm()` from `confirm-dialog.tsx`: `if (await confirm({ title, action: 'Delete' })) remove()`; destructive by default, mounted once in Providers, works inside dialogs. Never `window.confirm` |
| Form fields | `Input` (`icon`, `trailing`, `addon`), `Textarea`, `Select`, `Combobox`, wrapped in `Field` (label, hint, error, info) |
| Markdown we did not edit | `Markdown` (`markdown.tsx`), variants `plain` and `compact`; third-party HTML is sanitized (`src/lib/security/markdown-html.ts`) |
| Charts | `src/components/ui/charts` only (rule `chart`): `MetricChart`, `TrendCard`, cartesian, donut, funnel, radar, entity charts, series toggles |
| Other | `Stat`, `Delta`, `Pager`, `Tabs`, `Segmented`, `SelectionBar`, `Tooltip`, `InfoTip`, `toast` |

## Charts

- Colours come from `seriesColor`, `seriesColorFor`, `useSeriesColors`, `sequentialColor`, `emphasisColor`, `OTHER_COLOR` (`src/lib/theme/palette.ts`), never picked by hand and never `recharts` imported directly outside the chart folder.
- Several series: one slot per series by identity (first is blue; hiding one never repaints others). One measure across categories: all blue, with the reader's own row emphasized and others grey. Parts of one measure (stacks, donuts, funnels) step down the blue ramp; status tones only when the colour is the reading (sentiment, indexing state).
- Theme (`theme.tsx`): horizontal hairline grid only, no axis lines, 2px lines, bars rounded 4px, tooltip on the popover surface.
- Axis tops: pass `niceMax(dataMax)` (`format.ts`) as the domain end; it rounds up to 1, 2, 2.5 or 5 times a power of ten so Recharts 3 does not print a stray tick like "84%".

## Things to check

- `npm run lint:design` on changed files before merging UI work.
- New list or table: uses `DataTable` and an `EmptyState` of kind `table`.
- New delete button: goes through `useConfirm`.

## Gotchas and decisions

- There is no dark mode; do not add `dark:` variants.
- A shared component that replaces older ones ships with the old ones deleted.

## Key files

- `src/styles/theme.css`, `scripts/lint-design.mjs`
- `src/components/ui/data-table/DataTable.tsx`, `src/components/ui/empty-state/index.tsx`, `src/components/ui/panel.tsx`, `src/components/ui/confirm-dialog.tsx`
- `src/components/ui/charts/index.ts`, `src/components/ui/charts/format.ts`
- `src/components/layout/AppHeader.tsx`
