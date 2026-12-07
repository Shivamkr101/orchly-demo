'use client'
import { ClipboardIcon, ArrowTopRightOnSquareIcon, ArrowsPointingOutIcon } from '@heroicons/react/24/outline'
import { ClipboardDocumentCheckIcon, QuestionMarkCircleIcon, ListBulletIcon, WrenchIcon, CubeIcon, PlayCircleIcon, ChatBubbleLeftRightIcon, ScaleIcon, BookOpenIcon, StarIcon, NewspaperIcon, RocketLaunchIcon, LanguageIcon, BeakerIcon, ShareIcon, GlobeAltIcon, DocumentChartBarIcon, MegaphoneIcon, MicrophoneIcon, SpeakerWaveIcon, ChartPieIcon, EllipsisHorizontalCircleIcon, BuildingOffice2Icon, PencilSquareIcon, ChatBubbleOvalLeftEllipsisIcon, BuildingLibraryIcon, BriefcaseIcon, AcademicCapIcon, CodeBracketIcon, UsersIcon, CameraIcon, CommandLineIcon, HashtagIcon, EnvelopeIcon, CpuChipIcon, MusicalNoteIcon, TagIcon } from '@heroicons/react/20/solid'
import { CheckCircleIcon, XCircleIcon, HomeIcon } from '@heroicons/react/24/solid'

/**
 * Cell pieces shared by the citation tables.
 *
 * Pulled out of NestedCitationsTable so the DataTable-backed views render identical badges, brand
 * signals and hover actions to the nested one while the migration runs a view at a time.
 */

import React, { useState } from 'react'
import Image from 'next/image'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { getFaviconUrl } from '@/lib/favicon'

/**
 * Stable tone per type name, shared by the citation tables and the Citation-by-type cards, so a
 * label wears one colour across the whole page. Hashing the name (rather than indexing a list)
 * keeps it stable as types come and go.
 */
const TYPE_TONES: BadgeTone[] = ['blue', 'purple', 'orange', 'green', 'cyan', 'amber', 'red', 'pink', 'magenta', 'lime', 'yellow']

export function typeTone(typeName: string | null | undefined): BadgeTone {
  if (!typeName) return 'gray'
  const key = typeName.toLowerCase()
  let hash = 0
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) - hash) + key.charCodeAt(i)
    hash = hash & hash
  }
  return TYPE_TONES[Math.abs(hash) % TYPE_TONES.length]
}

/**
 * An icon per type, so a pill is recognisable before its label is read. Keyed on the values the
 * classifier actually emits; anything unmapped falls back to a tag, which is honest rather than
 * approximated by a wrong glyph.
 */
type IconType = React.ComponentType<{ className?: string; style?: React.CSSProperties }>

const TYPE_ICONS: Record<string, IconType> = {
  // content types
  listicle: ListBulletIcon,
  'how-to': WrenchIcon,
  product: CubeIcon,
  video: PlayCircleIcon,
  forum: ChatBubbleLeftRightIcon,
  comparison: ScaleIcon,
  docs: BookOpenIcon,
  review: StarIcon,
  news: NewspaperIcon,
  landing: RocketLaunchIcon,
  glossary: LanguageIcon,
  faq: QuestionMarkCircleIcon,
  research: BeakerIcon,
  social: ShareIcon,
  wiki: GlobeAltIcon,
  report: DocumentChartBarIcon,
  'press-release': MegaphoneIcon,
  'case-study': ClipboardDocumentCheckIcon,
  interview: MicrophoneIcon,
  podcast: SpeakerWaveIcon,
  infographic: ChartPieIcon,
  other: EllipsisHorizontalCircleIcon,
  // source types
  corporate: BuildingOffice2Icon,
  blog: PencilSquareIcon,
  youtube: PlayCircleIcon,
  reddit: ChatBubbleOvalLeftEllipsisIcon,
  government: BuildingLibraryIcon,
  linkedin: BriefcaseIcon,
  academic: AcademicCapIcon,
  medium: BookOpenIcon,
  github: CodeBracketIcon,
  facebook: UsersIcon,
  quora: QuestionMarkCircleIcon,
  instagram: CameraIcon,
  'stack-overflow': CommandLineIcon,
  'x-twitter': HashtagIcon,
  substack: EnvelopeIcon,
  'hacker-news': CpuChipIcon,
  tiktok: MusicalNoteIcon,
}

/**
 * Source types that are actual products get their real logo rather than an approximated glyph, since
 * people recognise the Reddit or YouTube mark instantly. `public/provider-logos` only carries the AI
 * providers, so these come from the same favicon service the tables already use for every domain.
 */
const BRAND_DOMAINS: Record<string, string> = {
  reddit: 'reddit.com',
  youtube: 'youtube.com',
  linkedin: 'linkedin.com',
  github: 'github.com',
  facebook: 'facebook.com',
  instagram: 'instagram.com',
  quora: 'quora.com',
  'stack-overflow': 'stackoverflow.com',
  'x-twitter': 'x.com',
  substack: 'substack.com',
  'hacker-news': 'news.ycombinator.com',
  tiktok: 'tiktok.com',
  medium: 'medium.com',
  wiki: 'wikipedia.org',
}

/** Icon for a content or source type: the real logo where one exists, otherwise a glyph in its colour. */
export function TypeIcon({ type, className = 'size-3.5' }: { type?: string | null; className?: string }) {
  const key = type?.toLowerCase()
  const brand = key ? BRAND_DOMAINS[key] : undefined
  if (brand) {
    return (
      <Image
        src={getFaviconUrl(brand)}
        alt=""
        width={14}
        height={14}
        className={`shrink-0 rounded-sm ${className}`}
        unoptimized
      />
    )
  }
  const Icon = (key && TYPE_ICONS[key]) || TagIcon
  return <Icon className={`shrink-0 ${className}`} />
}

/** "HowToGuide" reads as "How To Guide". */
export const formatContentType = (contentType: string) =>
  contentType.replace(/([A-Z])/g, ' $1').trim().replace(/\s+/g, ' ')

/** A content or source type as a tag in its own tone, with its icon. */
export function ContentTypeBadge({ contentType }: { contentType?: string | null }) {
  if (!contentType) return <span className="text-sm text-muted-foreground">-</span>
  return (
    <Badge size="lg" tone={typeTone(contentType)}>
      <TypeIcon type={contentType} />
      {formatContentType(contentType)}
    </Badge>
  )
}

/**
 * Whether the brand was found on the cited page.
 *
 * Three states, not two: a page can be checked and clean, or simply not scanned yet, and collapsing
 * those into one would read as "not mentioned" for pages we have never looked at.
 */
export function BrandMentionCell({
  mentionsBrand, domain, primaryBrandDomain,
}: {
  mentionsBrand?: boolean | null
  domain?: string
  primaryBrandDomain?: string
}) {
  if (primaryBrandDomain && domain?.toLowerCase() === primaryBrandDomain.toLowerCase()) {
    return (
      <div className="flex items-center justify-center gap-1.5">
        <HomeIcon className="size-4.5 text-interactive" />
        <span className="text-sm text-foreground">Own Website</span>
      </div>
    )
  }

  const state = mentionsBrand === true ? 'yes' : mentionsBrand === false ? 'no' : 'unknown'
  const cfg = {
    yes: {
      icon: <CheckCircleIcon className="tone-green size-4.5 text-tone-solid" />,
      label: 'Mentioned',
      help: 'Your brand was found in the content of this URL. A positive signal for visibility in AI answers.',
    },
    no: {
      icon: <XCircleIcon className="tone-red size-4.5 text-tone-solid" />,
      label: 'Not Mentioned',
      help: 'This URL was checked and your brand was not found in its content. A missed opportunity worth an outreach.',
    },
    unknown: {
      icon: <QuestionMarkCircleIcon className="size-4.5 text-muted-foreground" />,
      label: 'Not Scanned Yet',
      help: 'This URL has not been checked for brand mentions yet. Results usually appear within 24 hours of a citation first being seen.',
    },
  }[state]

  return (
    <div className="flex items-center justify-center gap-1.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <div className="flex cursor-help items-center gap-1.5">
            {cfg.icon}
            <span className="text-sm text-foreground">{cfg.label}</span>
          </div>
        </TooltipTrigger>
        <TooltipContent>{cfg.help}</TooltipContent>
      </Tooltip>
    </div>
  )
}

/**
 * Copy / open / expand, revealed on row hover.
 *
 * Uses `group-hover/row`, not plain `group-hover`: DataTable names its row group `group/row`, so an
 * unnamed variant would never fire inside it.
 */
export function RowActions({ link, onExpand }: { link: string; onExpand: () => void }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard?.writeText(link)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200) })
      .catch(() => {})
  }
  return (
    <div className="ml-auto flex shrink-0 items-center gap-0.5 pl-2 opacity-0 transition-opacity group-hover/row:opacity-100">
      <Button variant="ghost" size="icon-sm" onClick={(e) => { e.stopPropagation(); copy() }} title="Copy link" aria-label="Copy link">
        {copied ? <ClipboardDocumentCheckIcon /> : <ClipboardIcon />}
      </Button>
      <Button variant="ghost" size="icon-sm" asChild>
        <a href={link} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} title="Open in new tab" aria-label="Open in new tab">
          <ArrowTopRightOnSquareIcon />
        </a>
      </Button>
      <Button variant="secondary" size="xs" onClick={(e) => { e.stopPropagation(); onExpand() }} title="Expand details">
        <ArrowsPointingOutIcon />
        Expand
      </Button>
    </div>
  )
}

/** Favicon + linked title, with the domain and citation count underneath. */
export function SourceCell({
  url, title, domain, citations, onExpand,
}: {
  url: string
  title?: string
  domain?: string
  citations: number
  onExpand: () => void
}) {
  return (
    <div className="flex w-full min-w-0 items-center gap-3 overflow-hidden">
      <Image
        src={getFaviconUrl(domain || url)}
        alt=""
        width={20}
        height={20}
        className="shrink-0 rounded-sm"
        unoptimized
      />
      <div className="min-w-0 flex-1">
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="block truncate text-sm font-medium text-foreground hover:text-interactive"
          title={url}
        >
          {title?.trim() || url}
        </a>
        <div className="mt-0.5 truncate text-xs text-muted-foreground">
          {domain || url} &middot; {citations} citation{citations !== 1 ? 's' : ''}
        </div>
      </div>
      <RowActions link={url} onExpand={onExpand} />
    </div>
  )
}
