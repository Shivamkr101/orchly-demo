import { cva } from 'class-variance-authority'

/*
 * The one control surface. Input, Textarea, and the Select / Combobox / DatePicker triggers all use
 * it, so every field in the app has the same height, ring, hover and focus.
 * Spec: docs/platform/ui-conventions.md.
 *
 * A text field shows focus by turning its ring black. A trigger (a button that opens a list) keeps
 * the global keyboard focus ring instead and fills slightly while its list is open.
 * A trigger's empty state reads in black like a value: in a filter it means "all" (All Topics),
 * and the chevron already says it opens a list. Only text fields show a grey placeholder.
 * `active` marks a filter that is narrowing the view (a value other than "all"): black ring, light
 * fill, so a glance at a filter bar shows what is applied.
 */
export const fieldShell = cva(
  [
    'group/field w-full rounded-field bg-background text-sm text-foreground inset-ring inset-ring-input',
    'transition-[background-color,box-shadow] duration-150',
    'hover:inset-ring-border-emphasis',
    'has-[:disabled]:pointer-events-none has-[:disabled]:opacity-50 disabled:pointer-events-none disabled:opacity-50',
    'aria-invalid:inset-ring-destructive has-[[aria-invalid=true]]:inset-ring-destructive',
    /* Read-only: a quiet well, so a value you can copy but not edit looks different from a field. */
    'has-[input:read-only]:bg-subtle has-[textarea:read-only]:bg-subtle',
  ],
  {
    variants: {
      size: {
        sm: 'min-h-8',
        md: 'min-h-9',
        lg: 'min-h-10',
      },
      trigger: {
        true: [
          'flex items-center justify-between gap-2 px-3 text-left font-ui',
          'data-[state=open]:bg-selected data-[state=open]:inset-ring-border-emphasis',
          '[&_svg]:size-4.5 [&_svg]:shrink-0',
        ],
        false: 'focus-within:inset-ring-foreground',
      },
      active: {
        true: 'bg-hover inset-ring-foreground hover:inset-ring-foreground',
        false: '',
      },
    },
    defaultVariants: { size: 'md', trigger: false, active: false },
  },
)
