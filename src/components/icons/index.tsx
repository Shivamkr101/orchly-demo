import * as React from 'react'
import type { HomeIcon } from '@heroicons/react/24/outline'

/*
 * Icons: Heroicons, one library for the whole app.
 *
 *   outline  @heroicons/react/24/outline   the default, everywhere
 *   solid    @heroicons/react/20/solid     only for a filled state (an active item, a status mark)
 *
 * Sized with classes (size-4 in controls, size-3 in small tiles); colour comes from currentColor.
 * The few glyphs Heroicons lacks are drawn below in its outline style (24 grid, 1.5 stroke), so they
 * sit in the same set.
 */

/** Any icon component: a Heroicon or one of the extras below. */
export type IconComponent = typeof HomeIcon

type SvgProps = React.ComponentPropsWithoutRef<'svg'> & { title?: string }

function outline(name: string, children: React.ReactNode): IconComponent {
  const Icon = React.forwardRef<SVGSVGElement, SvgProps>(({ title, ...props }, ref) => (
    <svg
      ref={ref}
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      {...props}
    >
      {title && <title>{title}</title>}
      {children}
    </svg>
  ))
  Icon.displayName = name
  return Icon as unknown as IconComponent
}

export const CircleIcon = outline('CircleIcon', <circle cx="12" cy="12" r="8.25" />)

export const CircleDashedIcon = outline(
  'CircleDashedIcon',
  <circle cx="12" cy="12" r="8.25" strokeDasharray="3.2 3.2" />,
)

export const CircleDotIcon = outline(
  'CircleDotIcon',
  <>
    <circle cx="12" cy="12" r="8.25" />
    <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
  </>,
)

export const GripVerticalIcon = outline(
  'GripVerticalIcon',
  <g fill="currentColor" stroke="none">
    {[6, 12, 18].flatMap((y) => [9, 15].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.25" />))}
  </g>,
)

export const PanelLeftIcon = outline(
  'PanelLeftIcon',
  <>
    <rect x="3.75" y="4.5" width="16.5" height="15" rx="2.25" />
    <path d="M9.75 4.5v15" />
  </>,
)

/** A bot: AI crawlers and other automated visitors, as opposed to people (UserIcon). */
export const RobotIcon = outline(
  'RobotIcon',
  <>
    <path d="M12 8V4.5H8.25" />
    <rect x="4.5" y="8" width="15" height="11.25" rx="2.25" />
    <path d="M2.25 13.5h2.25M19.5 13.5h2.25M9.25 12.75v1.5M14.75 12.75v1.5" />
  </>,
)
