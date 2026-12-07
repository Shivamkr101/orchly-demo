import { cva } from 'class-variance-authority'

/*
 * The surfaces and rows every menu-like list shares: DropdownMenu, ContextMenu, Select, Combobox,
 * Command, Popover. One definition, so a menu row looks the same wherever it appears.
 * Spec: docs/platform/ui-conventions.md.
 *
 *   surface   radius 10, white at 90% over an 8px blur, layered shadow (it carries the edge)
 *   list      4px padding
 *   action    32px row, 12px side padding, radius 8, highlight is a 4% black fill
 *   option    same row, 8px side padding, 12px gap to leading media, 18px check on the right
 *   separator full bleed, 4px above and below
 *
 * Plain icons in a row are greyed. Anything that carries a tone (a status or priority chip, a
 * coloured flag) keeps its colour, so an option looks the same in the list as in the cell.
 *
 * The tone test matches a class token that STARTS with "tone-", not any class containing it: the
 * row's own class string holds this selector, so `[class*=tone-]` matched the row itself and
 * excluded every icon in every menu, leaving them black.
 */

/* The popover surface on its own, for floating things that are not menus (toasts, the selection
   bar, chart tooltips). Solid white: the shadow lifts it, nothing behind it is blurred. */
export const popoverSurface = 'bg-popover text-popover-foreground shadow-popover'

export const menuSurface = cva(
  [
    'z-100 min-w-45 overflow-hidden rounded-field p-1 text-sm',
    'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
    'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 duration-100',
  ],
  {
    variants: {
      tone: {
        light: popoverSurface,
        dark: 'bg-inverse text-inverse-foreground inset-ring inset-ring-border-inverse',
      },
    },
    defaultVariants: { tone: 'light' },
  },
)

export const menuItem = cva(
  [
    'relative flex h-8 cursor-default items-center rounded-lg text-sm font-ui outline-none select-none',
    // aria-disabled, not data-disabled: cmdk writes data-disabled="false" on every enabled item.
    'aria-disabled:pointer-events-none aria-disabled:opacity-50',
    /*
     * Icons are sized by the control, not by whatever they happen to be.
     *
     * `:is(svg, img)` and not `svg`, because a provider's mark is often a PNG: DataForSEO ships a
     * 512px square and DeepSeek a 128px one, and an <img> that no rule reaches renders at its own
     * size. A 512px logo in a 32px button is not a small mistake, and it is invisible in review
     * because every logo that happens to be an SVG looks right.
     *
     * object-contain with it, so a mark that is not square letterboxes into the icon box instead of
     * stretching to fill it.
     */
    '[&_:is(svg,img)]:size-4 [&_:is(svg,img)]:shrink-0 [&_img]:object-contain',
  ],
  {
    variants: {
      /* action: a command in a menu. option: a value in a list (Select, Combobox), check on the right. */
      kind: {
        action: 'gap-2 px-3',
        option: 'gap-3 pr-9 pl-2',
      },
      tone: {
        light:
          'text-foreground data-[highlighted]:bg-accent data-[selected=true]:bg-accent [&_svg:not([class^="tone-"],[class*="_tone-"],[class^="tone-"]_svg,[class*="_tone-"]_svg)]:text-foreground-secondary',
        dark: 'text-inverse-foreground data-[highlighted]:bg-background/10 [&_svg:not([class^="tone-"],[class*="_tone-"],[class^="tone-"]_svg,[class*="_tone-"]_svg)]:text-inverse-foreground/70',
      },
      destructive: {
        true: 'text-danger [&_svg]:text-danger!',
        false: '',
      },
      inset: { true: 'pl-9', false: '' },
    },
    defaultVariants: { kind: 'action', tone: 'light', destructive: false, inset: false },
  },
)

/* The check (or lock) at the right end of an option row. */
export const optionIndicator = 'absolute right-2.5 flex items-center [&_:is(svg,img)]:size-4.5 [&_svg]:text-foreground'
/* Leading media in an option row: an icon, a flag, a logo or an avatar. */
export const optionMedia = 'size-4.5 shrink-0 rounded-full object-cover'

/* A row with a second line: the item grows to fit and the text stacks. */
export const menuItemMultiline = 'h-auto min-h-8 items-start py-1.5 [&_svg]:mt-0.5'
export const menuItemDescription = 'block text-xs text-foreground-secondary'

export const menuLabel = 'px-3 pt-2 pb-1 text-xs text-foreground-secondary'
export const menuSeparator = '-mx-1 my-1 h-px bg-border'
export const menuShortcut = 'ml-auto text-xs text-muted-foreground'
/* The search row at the top of a searchable list. */
export const menuSearch = 'flex h-10 shrink-0 items-center gap-2 border-b border-border px-3 [&_:is(svg,img)]:size-4.5'
