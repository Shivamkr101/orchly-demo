import {
  AcademicCapIcon, AdjustmentsHorizontalIcon, ArrowPathIcon, ArrowTrendingDownIcon, ArrowTrendingUpIcon,
  BeakerIcon, BellIcon, BoltIcon, BookOpenIcon, BuildingStorefrontIcon, CalendarDaysIcon, CalendarIcon,
  ChartBarIcon, ChartBarSquareIcon, ChartPieIcon, ChatBubbleLeftIcon, ChatBubbleLeftRightIcon,
  ChatBubbleOvalLeftEllipsisIcon, CheckCircleIcon, CheckIcon, CircleStackIcon, ClipboardDocumentCheckIcon,
  ClipboardDocumentListIcon, ClockIcon, Cog6ToothIcon, CommandLineIcon, CreditCardIcon, CubeIcon,
  CursorArrowRaysIcon, DocumentCheckIcon, DocumentDuplicateIcon, DocumentIcon, DocumentTextIcon,
  EnvelopeIcon, EyeIcon, FaceSmileIcon, FilmIcon, FlagIcon, FolderIcon, FolderOpenIcon, FunnelIcon,
  GlobeAltIcon, GlobeAmericasIcon, HashtagIcon, HeartIcon, InboxIcon, InboxStackIcon, KeyIcon,
  LightBulbIcon, LinkIcon, ListBulletIcon, MagnifyingGlassIcon, MegaphoneIcon, NewspaperIcon,
  PaintBrushIcon, PaperClipIcon, PencilSquareIcon, PhotoIcon, PlayCircleIcon, PlayIcon,
  PresentationChartBarIcon, PresentationChartLineIcon, PuzzlePieceIcon, QueueListIcon, RectangleStackIcon,
  RocketLaunchIcon, ScaleIcon, ShieldCheckIcon, ShoppingBagIcon, ShoppingCartIcon, SignalIcon, SparklesIcon,
  Square3Stack3DIcon, Squares2X2Icon, StarIcon, TableCellsIcon, TagIcon, TrophyIcon, UserGroupIcon,
  UserIcon, UsersIcon, ViewColumnsIcon, WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline'
import * as React from 'react'

import { type IconComponent } from '@/components/icons'

/*
 * The drawings an empty state puts on its grid, and the small marks beside a help link.
 *
 * These are illustrations, not icons. An icon is a label on a control and has to survive at 16px
 * in a row of other icons; a drawing here has a whole screen to itself and one job, which is to
 * make "there is nothing here yet" feel like a considered moment rather than a missing panel.
 *
 * The language, so a new one drawn in a year still belongs:
 *
 *   grid      64 x 64, drawn generously into it: an object roughly 40 units across, centred.
 *   stroke    currentColor at the caller's weight, round caps and joins, no fills but the page's
 *             own background where one shape has to sit in front of another.
 *   hand      no ruled edges. Every long line bows a little (a quadratic with its control point a
 *             unit off the straight), corners are unequal, and a stroke may overshoot its corner.
 *             Perfect geometry is what makes an illustration read as a blown-up icon.
 *   view      a slight three-quarter tilt on anything with a face, so objects have a near and a
 *             far side rather than sitting flat on the screen.
 *
 * Surfaces do not name a drawing. They pass the Heroicon they already use for the feature, and
 * ART_FOR_ICON below translates it, so the whole app's empty states changed the day this file was
 * written without one call site being touched. A surface that wants a particular drawing can pass
 * `art` instead.
 */

export type ArtKey =
  | 'document' | 'chart' | 'trend' | 'pie' | 'table' | 'search' | 'link' | 'spark'
  | 'inbox' | 'chat' | 'layers' | 'play' | 'people' | 'trophy' | 'tag' | 'bag'
  | 'scale' | 'image' | 'smile' | 'clock' | 'checklist' | 'calendar' | 'plug'
  | 'globe' | 'cap' | 'folder' | 'flag'

export interface ArtProps {
  className?: string
  /** Stroke weight in grid units. The caller sets it from the rendered size: see illustration.tsx. */
  weight?: number
}

const art = (name: string, children: React.ReactNode) => {
  const Art = ({ className, weight = 1.5 }: ArtProps) => (
    <svg
      aria-hidden
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth={weight}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {children}
    </svg>
  )
  Art.displayName = name
  return Art
}

/* A sheet of paper with a turned corner: an article, a page, anything written. */
const DocumentArt = art('DocumentArt', (
  <>
    <path d="M17.6 14.2c0-1.1.8-2 1.9-2.1 4.9-.4 12-.6 17.9-.5l8.9 8.6c.3 9.6.3 21.5-.1 31.4-.1 1.1-1 1.9-2.1 2-7.9.6-17.5.6-24.6.1a2 2 0 0 1-1.8-1.9c-.5-10.5-.5-27.6-.1-37.6Z" />
    <path d="M37.3 11.7c.1 3 .3 5.7.5 8.1 2.7.3 5.6.4 8.4.4" />
    <path d="M24.4 30.7c4.9-.6 11-.7 16.2-.4" />
    <path d="M24.3 38.2c3.8-.5 8.4-.6 12.1-.3" />
    <path d="M24.5 45.6c2.8-.4 6.3-.5 9-.3" />
  </>
))

/* Bars rising out of a baseline, the columns a touch uneven. */
const ChartArt = art('ChartArt', (
  <>
    <path d="M12.5 51.8c11.9.9 27.4 1 39.2.2" />
    <path d="M19 51.6c-.3-4.2-.4-8.3-.2-12.3 2.8-.4 5.3-.4 7.7-.1.4 4 .4 8.2.1 12.3" />
    <path d="M30.5 51.6c-.5-7.9-.6-15.8-.3-23.4 2.9-.4 5.4-.4 7.9-.1.3 7.7.3 15.6-.1 23.4" />
    <path d="M41.9 51.6c-.4-11.9-.5-23.1-.2-33.6 2.9-.4 5.4-.4 7.9-.1.3 11 .3 22.4-.1 33.7" />
  </>
))

/* A line climbing past a few points, with an arrowhead that overshoots its corner. */
const TrendArt = art('TrendArt', (
  <>
    <path d="M12.7 14c-.6 12.3-.6 25.6-.1 37.6 12.1.9 27.3 1 39.3.2" />
    <path d="M19.4 43.4c3.8-3.6 7.3-7.2 10.3-10.6 2.8 2.1 5.2 4 7.3 5.7 3.8-4.7 7.6-9.6 11.1-14.3" />
    <path d="M40.4 22.2c2.8-.5 5.4-.7 7.9-.7.3 2.6.4 5.2.3 7.8" />
  </>
))

/* A disc with one slice lifted a little away from the rest. */
const PieArt = art('PieArt', (
  <>
    <path d="M31 13.4a18.7 18.7 0 0 0-2.9 36.9 18.7 18.7 0 0 0 21-12.6" />
    <path d="M36.5 12.2a18.7 18.7 0 0 1 15 15.4c-4.9 1.5-9.8 2.6-14.7 3.3-.9-6.3-1-12.6-.3-18.7Z" />
    <path d="M31.2 22.7c-.3 3.5-.3 7 0 10.4 3.4.4 6.7.5 10 .3" />
  </>
))

/* A ruled sheet: a header row that is a shade heavier, then cells. */
const TableArt = art('TableArt', (
  <>
    <path d="M12.3 16.4c0-1.1.9-2 2-2.1 12.3-.7 23.6-.7 35.3-.1 1.1 0 2 .9 2 2 .4 10.5.4 21 0 31.4a2 2 0 0 1-1.9 1.9c-11.6.7-23.2.7-35.3.1a2 2 0 0 1-2-1.9c-.5-10.4-.5-20.9-.1-31.3Z" />
    <path d="M12.6 25.4c12.9-.8 26.1-.8 39 0" />
    <path d="M12.9 37.2c12.7-.7 25.7-.7 38.5 0" />
    <path d="M26 25.1c-.5 8.1-.5 16.3 0 24.4" />
    <path d="M38.5 25.1c-.5 8.1-.5 16.3 0 24.4" />
  </>
))

/* A glass held over a sheet, its handle running off to the corner. */
const SearchArt = art('SearchArt', (
  <>
    <path d="M14.4 15.3c0-1.1.9-2 2-2.1 6.6-.5 13.2-.6 19.5-.3" />
    <path d="M14.1 24.5c-.4 8.4-.3 17.1.1 25.3 0 1.1.9 1.9 2 2 4 .3 8.1.4 12.1.3" />
    <path d="M42.2 27.2a11.6 11.6 0 1 1-23.2.6 11.6 11.6 0 0 1 23.2-.6Z" />
    <path d="m39.2 36.4 9.9 10.2" />
  </>
))

/* Two links of a chain, meeting at a slight angle. */
const LinkArt = art('LinkArt', (
  <>
    <path d="M28.6 21.6c2.1-2.3 4.3-4.5 6.6-6.6a9.4 9.4 0 0 1 13.3 13.3c-2.1 2.3-4.3 4.5-6.6 6.6" />
    <path d="M35.7 42.6c-2.1 2.3-4.3 4.5-6.6 6.6a9.4 9.4 0 0 1-13.3-13.3c2.1-2.3 4.3-4.5 6.6-6.6" />
    <path d="M25.6 38.8c4.3-4.5 8.7-8.9 13.2-13.1" />
  </>
))

/* A four-point spark with two smaller ones keeping it company. */
const SparkArt = art('SparkArt', (
  <>
    <path d="M28.5 13.7c1.3 6.2 2.5 10.4 4 12.3 1.8 2.3 6 3.8 12.4 5.4-6.3 1.6-10.4 3.2-12.3 5.4-1.7 2-3 6.2-4.1 12.4-1.2-6.3-2.5-10.5-4.2-12.5-1.8-2.1-5.9-3.7-12.2-5.3 6.3-1.6 10.4-3.1 12.3-5.3 1.7-2 3-6.2 4.1-12.4Z" />
    <path d="M46.6 39.9c.7 3 1.3 4.9 2 5.8.8 1 2.6 1.7 5.5 2.5-2.9.8-4.7 1.6-5.5 2.5-.8 1-1.4 2.8-2 5.8-.6-3-1.2-4.8-2-5.8-.8-1-2.5-1.7-5.4-2.5 2.9-.8 4.6-1.5 5.4-2.5.8-.9 1.4-2.8 2-5.8Z" />
    <path d="M47.7 12.4c.5 2.2 1 3.6 1.5 4.2.6.8 1.9 1.3 4 1.8-2.1.6-3.4 1.2-4 1.9-.6.7-1 2-1.5 4.2-.4-2.2-.9-3.5-1.5-4.2-.5-.7-1.8-1.2-3.9-1.8 2.1-.5 3.4-1.1 3.9-1.8.6-.7 1.1-2 1.5-4.3Z" />
  </>
))

/* A tray, its mouth open toward you. */
const InboxArt = art('InboxArt', (
  <>
    <path d="M13.4 34.8c1.5-6.4 3.4-12 5.5-16.8.4-.9 1.2-1.4 2.1-1.5 7.4-.5 14.7-.5 22.1 0 .9 0 1.7.6 2.1 1.4 2.2 4.8 4.1 10.4 5.6 16.8" />
    <path d="M12.9 35c-.3 4.3-.3 8.5 0 12.6.1 1.1 1 1.9 2 2 12.3.8 22.9.8 34.2 0 1.1 0 1.9-.9 2-2 .3-4.1.3-8.3 0-12.6-4.5-.4-8.8-.5-13-.4-.6 3.1-2.5 4.7-5.8 4.9-3.6.2-5.8-1.4-6.6-4.8-4.2-.1-8.5 0-12.8.3Z" />
  </>
))

/* Two bubbles, the far one behind and a shade smaller. */
const ChatArt = art('ChatArt', (
  <>
    <path d="M11.9 22.1c-.1-1.1.7-2.1 1.8-2.2 8.8-.8 17.3-.8 25.9 0 1.1.1 1.9 1 1.9 2.1.3 5.6.3 11.2-.1 16.6-.1 1.1-.9 1.9-2 2-3.8.4-7.5.5-11.2.5-3.1 2.3-6.2 4.3-9.3 6 .2-2.1.4-4.1.8-6.1-2.1-.2-4.2-.3-6.2-.5a2 2 0 0 1-1.8-1.9c-.4-5.4-.4-11-.1-16.5Z" />
    <path d="M45.9 27.1c1.9.1 3.7.3 5.6.4 1.1.1 1.9 1 1.9 2.1.3 4.3.2 8.6-.1 12.8-.1 1.1-.9 1.9-2 2-1.3.1-2.6.2-3.9.3.1 1.6.3 3.2.5 4.8-2.4-1.5-4.8-3.2-7.2-5-2 0-4.1-.1-6.1-.2" />
  </>
))

/* Three sheets, stacked and fanned. */
const LayersArt = art('LayersArt', (
  <>
    <path d="M31.2 12.7c6.8 2.6 13.3 5.4 19.4 8.4-6.1 3.1-12.6 5.9-19.4 8.5-6.9-2.6-13.4-5.4-19.5-8.5 6.1-3 12.6-5.8 19.5-8.4Z" />
    <path d="M13.4 30.9c-.6.3-1.2.5-1.7.8 6.1 3.1 12.6 5.9 19.5 8.5 6.8-2.6 13.3-5.4 19.4-8.5-.5-.3-1.1-.5-1.7-.8" />
    <path d="M13.4 40.9c-.6.3-1.2.5-1.7.8 6.1 3.1 12.6 5.9 19.5 8.5 6.8-2.6 13.3-5.4 19.4-8.5-.5-.3-1.1-.5-1.7-.8" />
  </>
))

/* A frame with a play mark set slightly right of centre, the way a cursor sits. */
const PlayArt = art('PlayArt', (
  <>
    <path d="M12.4 17.4c0-1.2.9-2.1 2-2.2 12.4-.8 23.9-.8 35.6-.1 1.1 0 2 .9 2 2 .4 9.9.4 19.7 0 29.4 0 1.1-.9 2-2 2-11.7.8-23.4.8-35.6 0a2 2 0 0 1-2-1.9c-.5-9.7-.5-19.5 0-29.2Z" />
    <path d="M27.8 23.6c5 2.3 9.7 4.9 14.1 7.7-4.4 3-9.1 5.6-14.1 7.9-.5-5.2-.5-10.4 0-15.6Z" />
  </>
))

/* Two figures, the far one half behind. */
const PeopleArt = art('PeopleArt', (
  <>
    <path d="M34.5 23.7a8.1 8.1 0 1 1-16.2.5 8.1 8.1 0 0 1 16.2-.5Z" />
    <path d="M11.6 49.6c.4-6.1 5-10.8 11.2-11.4 2.3-.2 4.5-.2 6.7 0 6.2.6 10.8 5.3 11.2 11.4-9.7.9-19.4.9-29.1 0Z" />
    <path d="M40.2 17.4a7.4 7.4 0 0 1 4 14 7.4 7.4 0 0 1-4.5.8" />
    <path d="M45.4 37.7c4.7 1.1 7.8 4.7 8.2 9.5-2.1.3-4.2.5-6.3.6" />
  </>
))

/* A cup with its handles, on a plinth. */
const TrophyArt = art('TrophyArt', (
  <>
    <path d="M21.2 14.4c7-.5 13.9-.5 21.1 0 .5 6.8.2 12.4-1 16.8-1.4 5-4.5 7.6-9.5 7.7-5.1.1-8.2-2.5-9.6-7.6-1.2-4.4-1.5-10-1-16.9Z" />
    <path d="M21.1 19.5c-2.6-.4-4.9-.3-6.8.3-.4 5.4 2 8.6 7.3 9.6" />
    <path d="M42.3 19.5c2.6-.4 4.9-.3 6.8.3.4 5.4-2 8.6-7.3 9.6" />
    <path d="M31.8 38.9c.2 3.4.2 6.3 0 8.7" />
    <path d="M21.6 50.2c.4-1.7 1.9-2.9 3.6-3 4.4-.3 8.7-.3 13.1 0 1.7.1 3.2 1.3 3.6 3-6.8.5-13.5.5-20.3 0Z" />
  </>
))

/* A tag hanging on its eyelet. */
const TagArt = art('TagArt', (
  <>
    <path d="M14.1 16.1c0-1.1.8-1.9 1.9-2 4.7-.4 9.4-.5 14.1-.3 1 0 1.9.4 2.6 1.1 5.5 5.4 10.9 10.8 16.1 16.4.8.8.8 2.1 0 2.9-4.9 5.2-10 10.2-15.3 15-.8.8-2.1.7-2.9-.1-5.5-5.3-10.8-10.7-16-16.3a3.5 3.5 0 0 1-1-2.5c-.1-4.7 0-9.5.5-14.2Z" />
    <path d="M25.6 23.3a3.7 3.7 0 1 1-7.4.2 3.7 3.7 0 0 1 7.4-.2Z" />
  </>
))

/* A bag with a handle that does not quite meet its seams. */
const BagArt = art('BagArt', (
  <>
    <path d="M14.8 23.6c0-1.1.9-2 2-2.1 10-.6 19.3-.6 29.3 0 1.1 0 1.9.9 2 2 1 8.8 1.3 17.3.9 25.4a2 2 0 0 1-1.9 1.9c-10.5.7-20.8.7-31.3 0a2 2 0 0 1-1.9-1.9c-.4-8.1-.1-16.6.9-25.3Z" />
    <path d="M24.1 29.4c-.5-5.2-.4-9.1.4-11.7 1-3.2 3.4-4.8 7.1-4.8 3.8 0 6.2 1.6 7.2 4.8.8 2.6.9 6.5.4 11.7" />
  </>
))

/* A balance, its beam tipped a degree or two. */
const ScaleArt = art('ScaleArt', (
  <>
    <path d="M31.8 12.9c.4 12.4.4 24.8 0 37.1" />
    <path d="M14.4 20.4c11.7-1.2 23.3-1.2 34.9 0" />
    <path d="M22.6 50.4c6.1-.5 12.2-.5 18.3 0" />
    <path d="M14.4 20.7c-2.1 4.6-3.8 9.1-5.1 13.4 3.5 2.6 6.9 2.6 10.3 0-1.4-4.3-3.1-8.8-5.2-13.4Z" />
    <path d="M49.2 20.7c-2.1 4.6-3.8 9.1-5.2 13.4 3.5 2.6 6.9 2.6 10.4 0-1.4-4.3-3.1-8.8-5.2-13.4Z" />
  </>
))

/* A picture: a hill, a smaller hill, and a sun off to one side. */
const ImageArt = art('ImageArt', (
  <>
    <path d="M12.3 18.4c0-1.1.9-2 2-2.1 12.3-.7 23.6-.7 35.3-.1 1.1 0 2 .9 2 2 .4 9.4.4 18.8 0 28.1a2 2 0 0 1-1.9 1.9c-11.6.7-23.2.7-35.3.1a2 2 0 0 1-2-1.9c-.5-9.3-.5-18.7-.1-28Z" />
    <path d="M12.6 43.1c4.4-4.9 8.7-9.5 12.9-13.7 4.1 3.6 8 7.2 11.7 10.9 2.5-2.4 5-4.6 7.4-6.7 2.6 2.1 5.2 4.3 7.6 6.6" />
    <path d="M44.3 24.8a3.5 3.5 0 1 1-7 .2 3.5 3.5 0 0 1 7-.2Z" />
  </>
))

/* A face that is pleased about something. */
const SmileArt = art('SmileArt', (
  <>
    <path d="M51.7 31.8a19.8 19.8 0 1 1-39.6.5 19.8 19.8 0 0 1 39.6-.5Z" />
    <path d="M24.7 39.4c4.6 3.1 9.3 3.1 14.2 0" />
    <path d="M24.6 25.8c0 1.4.1 2.7.2 3.9" />
    <path d="M39.2 25.8c0 1.4-.1 2.7-.2 3.9" />
  </>
))

/* A clock, its hands on a time that is not the top of the hour. */
const ClockArt = art('ClockArt', (
  <>
    <path d="M51.7 31.8a19.8 19.8 0 1 1-39.6.5 19.8 19.8 0 0 1 39.6-.5Z" />
    <path d="M31.9 19.9c.2 4.2.2 8.3 0 12.2 3.3 1.9 6.5 3.9 9.5 6" />
  </>
))

/* Two ticks down a list, and the lines they belong to. */
const ChecklistArt = art('ChecklistArt', (
  <>
    <path d="m13.1 22.2 3.6 3.7 6.6-7.4" />
    <path d="m13.1 40.4 3.6 3.7 6.6-7.4" />
    <path d="M30.3 22.9c6.9-.6 13.7-.7 20.6-.3" />
    <path d="M30.2 41.1c6.9-.6 13.7-.7 20.6-.3" />
  </>
))

/* A month, with one day ringed. */
const CalendarArt = art('CalendarArt', (
  <>
    <path d="M12.4 21.4c0-1.1.9-2 2-2.1 12.3-.7 23.6-.7 35.3-.1 1.1 0 2 .9 2 2 .4 9.2.4 18.4 0 27.4a2 2 0 0 1-1.9 1.9c-11.6.7-23.2.7-35.3.1a2 2 0 0 1-2-1.9c-.5-9.1-.5-18.3-.1-27.3Z" />
    <path d="M12.7 29.9c12.9-.8 26.1-.8 39 0" />
    <path d="M21.8 13.4c.1 3.6.2 6.9.1 9.9" />
    <path d="M42.3 13.4c.1 3.6.2 6.9.1 9.9" />
    <path d="M28.1 39.8a4 4 0 1 1-8 .2 4 4 0 0 1 8-.2Z" />
  </>
))

/* A plug and a socket, a unit apart: the moment before something is connected. */
const PlugArt = art('PlugArt', (
  <>
    <path d="M11.6 24.6c0-1.2 1-2.2 2.2-2.3 3.9-.2 7.8-.2 11.7 0 .5 6.5.5 13.1 0 19.6-3.9.2-7.8.2-11.7 0a2.2 2.2 0 0 1-2.2-2.2c-.3-5-.3-10.1 0-15.1Z" />
    <path d="M25.6 27.9c2.5-.3 5-.3 7.4-.1" />
    <path d="M25.6 36.7c2.5-.3 5-.3 7.4-.1" />
    <path d="M52.4 24.6c0-1.2-1-2.2-2.2-2.3-3.9-.2-7.8-.2-11.7 0-.5 6.5-.5 13.1 0 19.6 3.9.2 7.8.2 11.7 0a2.2 2.2 0 0 0 2.2-2.2c.3-5 .3-10.1 0-15.1Z" />
    <path d="M44.2 28.4c.1 1.1.1 2.1 0 3.1" />
    <path d="M44.2 33.9c.1 1.1.1 2.1 0 3.1" />
  </>
))

/* A globe with its meridian leaning. */
const GlobeArt = art('GlobeArt', (
  <>
    <path d="M51.7 31.8a19.8 19.8 0 1 1-39.6.5 19.8 19.8 0 0 1 39.6-.5Z" />
    <path d="M13.2 25.2c12.3 3 24.6 3 37 0" />
    <path d="M13.2 39c12.3-3 24.6-3 37 0" />
    <path d="M31.9 12.1c5.6 12.9 5.6 26 0 39.4-5.7-13.4-5.7-26.5 0-39.4Z" />
  </>
))

/* A mortar board: the mark of something to read and learn from. */
const CapArt = art('CapArt', (
  <>
    <path d="M31.9 15.1c7.1 2.7 14 5.6 20.6 8.7-6.6 3.2-13.5 6.1-20.6 8.8-7.2-2.7-14.1-5.6-20.7-8.8 6.6-3.1 13.5-6 20.7-8.7Z" />
    <path d="M20.3 28.2c-.4 4.6-.4 9.1 0 13.5 7.8 4.3 15.4 4.3 23 0 .4-4.4.4-8.9 0-13.5" />
    <path d="M52.1 24.4c.5 4.4.6 8.7.3 12.9" />
  </>
))

/* A folder, its front flap standing slightly proud. */
const FolderArt = art('FolderArt', (
  <>
    <path d="M12.3 19.5c0-1.1.9-2 2-2.1 4.6-.3 9.1-.4 13.7-.3.8 0 1.5.4 2 1 1.1 1.3 2.2 2.6 3.2 3.9 5.6.1 11.1.3 16.5.6 1.1 0 2 .9 2 2 .4 8.5.4 17 0 25.2a2 2 0 0 1-1.9 1.9c-11.6.7-23.2.7-35.3.1a2 2 0 0 1-2-1.9c-.5-10.1-.5-20.3-.2-30.4Z" />
    <path d="M12.6 30.7c12.9-.8 26.1-.8 39 0" />
  </>
))

/* A flag on a pole, the cloth caught by a little wind. */
const FlagArt = art('FlagArt', (
  <>
    <path d="M17.3 12.6c-.6 12.9-.7 25.9-.3 38.9" />
    <path d="M17.6 15.4c9.9-2.4 19.7-2.4 29.5 0-1.7 4.6-1.7 9.2 0 13.9-9.8 2.4-19.6 2.4-29.5 0" />
  </>
))

export const ART: Record<ArtKey, (props: ArtProps) => React.JSX.Element> = {
  document: DocumentArt,
  chart: ChartArt,
  trend: TrendArt,
  pie: PieArt,
  table: TableArt,
  search: SearchArt,
  link: LinkArt,
  spark: SparkArt,
  inbox: InboxArt,
  chat: ChatArt,
  layers: LayersArt,
  play: PlayArt,
  people: PeopleArt,
  trophy: TrophyArt,
  tag: TagArt,
  bag: BagArt,
  scale: ScaleArt,
  image: ImageArt,
  smile: SmileArt,
  clock: ClockArt,
  checklist: ChecklistArt,
  calendar: CalendarArt,
  plug: PlugArt,
  globe: GlobeArt,
  cap: CapArt,
  folder: FolderArt,
  flag: FlagArt,
}

// what a surface's icon means

/*
 * A surface names its subject with the Heroicon it already uses in its nav item and its page
 * header. This is where that name becomes a drawing.
 *
 * Grouped by what the thing IS, not by what it looks like: ChartBarIcon and
 * PresentationChartLineIcon are both "a reading of numbers over time", so both arrive at the same
 * illustration and the app does not end up with two nearly-identical drawings.
 *
 * An icon with no entry falls back to the icon itself, drawn thin and large on the grid. That is a
 * deliberate soft landing rather than a placeholder: a new surface looks reasonable on day one and
 * gets its drawing when someone adds a line here.
 */
const ART_FOR_ICON = new Map<IconComponent, ArtKey>()
const maps = (key: ArtKey, ...icons: IconComponent[]) => icons.forEach((i) => ART_FOR_ICON.set(i, key))

maps('document',
  DocumentTextIcon, DocumentIcon, DocumentCheckIcon, DocumentDuplicateIcon, NewspaperIcon,
  BookOpenIcon, PencilSquareIcon)
maps('chart', ChartBarIcon, ChartBarSquareIcon, PresentationChartBarIcon, SignalIcon)
maps('trend', ArrowTrendingUpIcon, ArrowTrendingDownIcon, PresentationChartLineIcon, EyeIcon)
maps('pie', ChartPieIcon)
maps('table', TableCellsIcon, Squares2X2Icon, ViewColumnsIcon, ListBulletIcon, QueueListIcon)
maps('search', MagnifyingGlassIcon, FunnelIcon, AdjustmentsHorizontalIcon, BeakerIcon)
maps('link', LinkIcon, PaperClipIcon)
maps('spark', SparklesIcon, BoltIcon, LightBulbIcon, RocketLaunchIcon, CursorArrowRaysIcon)
maps('inbox', InboxIcon, InboxStackIcon, EnvelopeIcon)
maps('chat', ChatBubbleLeftRightIcon, ChatBubbleLeftIcon, ChatBubbleOvalLeftEllipsisIcon, MegaphoneIcon)
maps('layers', Square3Stack3DIcon, RectangleStackIcon, CircleStackIcon, CubeIcon)
maps('play', PlayIcon, PlayCircleIcon, FilmIcon)
maps('people', UserGroupIcon, UsersIcon, UserIcon)
maps('trophy', TrophyIcon, StarIcon)
maps('tag', TagIcon, HashtagIcon)
maps('bag', ShoppingBagIcon, ShoppingCartIcon, BuildingStorefrontIcon, CreditCardIcon)
maps('scale', ScaleIcon)
maps('image', PhotoIcon, PaintBrushIcon)
maps('smile', FaceSmileIcon, HeartIcon)
maps('clock', ClockIcon, ArrowPathIcon)
maps('checklist',
  CheckIcon, CheckCircleIcon, ClipboardDocumentListIcon, ClipboardDocumentCheckIcon, ShieldCheckIcon)
maps('calendar', CalendarDaysIcon, CalendarIcon, BellIcon)
maps('plug', PuzzlePieceIcon, Cog6ToothIcon, WrenchScrewdriverIcon, CommandLineIcon, KeyIcon)
maps('globe', GlobeAltIcon, GlobeAmericasIcon)
maps('cap', AcademicCapIcon)
maps('folder', FolderIcon, FolderOpenIcon)
maps('flag', FlagIcon)

export function artForIcon(icon?: IconComponent): ArtKey | undefined {
  return icon ? ART_FOR_ICON.get(icon) : undefined
}
