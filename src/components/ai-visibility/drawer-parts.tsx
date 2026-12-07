'use client'
import { CheckCircleIcon, XCircleIcon } from '@heroicons/react/24/solid'

import React from 'react'
import { Badge } from '@/components/ui/badge'
import { getFaviconUrl } from '@/lib/favicon'

/*
 * The pieces the answer and page drawers share (response, cited page, prompt, source), so a label
 * row, a yes/no mark and a cited link read the same in each.
 */

/** "Label:  value" in the attribute block at the top of a drawer. */
export function AttrRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <span className="min-w-40 shrink-0 text-sm text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-foreground">{children}</div>
    </div>
  )
}

/** A green tick or a red cross with its label: mentioned / not mentioned, cited / not cited. */
export function StatusMark({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {ok
        ? <CheckCircleIcon className="tone-green size-4 shrink-0 text-tone-solid" />
        : <XCircleIcon className="tone-red size-4 shrink-0 text-tone-solid" />}
      {children}
    </span>
  )
}

/** The right-hand column of a two-column drawer: a title, a line of explanation, then content. */
export function SidePanel({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="lg:border-l lg:border-border lg:pl-6">
      <h4 className="text-sm font-medium text-foreground">{title}</h4>
      {description && <p className="mb-3 text-xs text-muted-foreground">{description}</p>}
      {children}
    </div>
  )
}

/** One cited or outbound link: favicon, domain (with an optional tag), the link, its order. */
export function LinkRow({
  domain, href, label, detail, index, tag,
}: {
  domain: string
  href?: string | null
  label?: React.ReactNode
  /** A line under the link, such as the page title. */
  detail?: React.ReactNode
  index: number
  tag?: React.ReactNode
}) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl p-2 transition-colors hover:bg-hover">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={getFaviconUrl(domain)} alt="" width={18} height={18} className="mt-0.5 shrink-0 rounded-sm" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate text-sm font-medium text-foreground">
          {domain}
          {tag}
        </p>
        {href && (
          <a href={href} target="_blank" rel="noopener noreferrer" className="mt-0.5 block truncate text-xs text-foreground-secondary hover:text-interactive hover:underline">
            {label || href}
          </a>
        )}
        {detail && <p className="mt-0.5 truncate text-xs text-foreground-secondary">{detail}</p>}
      </div>
      <Badge size="sm">{index}</Badge>
    </div>
  )
}
