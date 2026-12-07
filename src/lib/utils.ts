import { type ClassValue, clsx } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

/* tailwind-merge does not read the theme, so custom scale names are registered here or it would
   treat `text-2xs` as a colour and drop the text colour beside it. Keep in step with theme.css. */
const twMerge = extendTailwindMerge<'heading'>({
  extend: {
    theme: {
      text: ['2xs', 'xm'],
      shadow: ['control', 'card', 'popover', 'dialog'],
      radius: ['tag', 'field'],
      'font-weight': ['ui'],
      spacing: ['gutter', 'page-top', 'section', 'card', 'row', 'row-head'],
    },
    classGroups: {
      heading: ['heading-page', 'heading-section', 'heading-group'],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
