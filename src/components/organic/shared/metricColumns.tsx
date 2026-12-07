'use client'

/**
 * The metric column sets the organic tables share, so a Clicks or Sessions column is defined once
 * whichever table (a dimension, a group, the combined view) it appears in.
 */
import React from 'react'
import type { TableColumn } from '@/components/ui/data-table/types'
import { fmt, fmtPct, fmtPos, fmtRev, sourceGroupHeader, sourceHeader, trendCell, valueTrendCell } from './tableCells'
import { GA_INFO, METRIC_INFO, SEARCH_INFO } from './columnInfo'

/** A URL as its path, since every row is the same site. */
export const toPath = (v: string) => String(v).replace(/^https?:\/\/[^/]+/, '') || v

/** A dimension value: the path for pages, "(not set)" when empty. */
export const dimLabel = (v: string, isPath: boolean) => (isPath ? toPath(v) : v || '(not set)')

/** A first-column value that filters the page to itself when clicked. */
export function PickValue({ children, onPick }: { children: React.ReactNode; onPick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      title="Filter by this value"
      className="block max-w-110 truncate text-left text-foreground hover:text-interactive hover:underline"
    >
      {children}
    </button>
  )
}

/** A plain first-column value. */
export function DimText({ children, emphasis }: { children: React.ReactNode; emphasis?: boolean }) {
  return <span className={emphasis ? 'block max-w-105 truncate font-medium text-foreground' : 'block max-w-105 truncate text-foreground'}>{children}</span>
}

/** Search Console / Bing: clicks, impressions, CTR, position, each with its period change. */
export function searchMetricColumns<T>(): TableColumn<T>[] {
  return [
    { id: 'clicks', accessorKey: 'clicks', header: 'Clicks', size: 130, meta: { align: 'right', label: 'Clicks', info: SEARCH_INFO.clicks }, sortDescFirst: true, cell: trendCell('clicks', fmt) },
    { id: 'impressions', accessorKey: 'impressions', header: 'Impressions', size: 160, meta: { align: 'right', label: 'Impressions', info: SEARCH_INFO.impressions }, sortDescFirst: true, cell: trendCell('impressions', fmt) },
    { id: 'ctr', accessorKey: 'ctr', header: 'CTR', size: 110, meta: { align: 'right', label: 'CTR', info: SEARCH_INFO.ctr }, sortDescFirst: true, cell: trendCell('ctr', fmtPct) },
    { id: 'position', accessorKey: 'position', header: 'Position', size: 130, meta: { align: 'right', label: 'Position', info: SEARCH_INFO.position }, sortDescFirst: false, cell: trendCell('position', fmtPos) },
  ] as TableColumn<T>[]
}

/** GA4: sessions, users, views, conversions, revenue, each with its period change. */
export function gaMetricColumns<T>(): TableColumn<T>[] {
  return [
    { id: 'sessions', accessorKey: 'sessions', header: 'Sessions', size: 130, meta: { align: 'right', label: 'Sessions', info: GA_INFO.sessions }, sortDescFirst: true, cell: trendCell('sessions', fmt) },
    { id: 'users', accessorKey: 'users', header: 'Users', size: 120, meta: { align: 'right', label: 'Users', info: GA_INFO.users }, sortDescFirst: true, cell: trendCell('users', fmt) },
    { id: 'views', accessorKey: 'views', header: 'Views', size: 120, meta: { align: 'right', label: 'Views', info: GA_INFO.views }, sortDescFirst: true, cell: trendCell('views', fmt) },
    { id: 'conversions', accessorKey: 'conversions', header: 'Conv.', size: 120, meta: { align: 'right', label: 'Conversions', info: GA_INFO.conversions }, sortDescFirst: true, cell: trendCell('conversions', fmt) },
    { id: 'revenue', accessorKey: 'revenue', header: 'Revenue', size: 130, meta: { align: 'right', label: 'Revenue', info: GA_INFO.revenue }, sortDescFirst: true, cell: trendCell('revenue', fmtRev) },
  ] as TableColumn<T>[]
}

/** Search Console and GA4 side by side, banded under each product's header. */
export function combinedMetricColumns<T>(): TableColumn<T>[] {
  return [
    {
      id: 'sc', header: sourceGroupHeader('Search Console', 'gsc'),
      columns: [
        { id: 'clicks', accessorKey: 'clicks', header: sourceHeader('Clicks', 'gsc'), size: 150, minSize: 120, meta: { align: 'right', label: 'Clicks', info: METRIC_INFO.clicks }, sortDescFirst: true, cell: valueTrendCell('clicks', fmt) },
        { id: 'impressions', accessorKey: 'impressions', header: sourceHeader('Impr.', 'gsc'), size: 160, minSize: 120, meta: { align: 'right', label: 'Impressions', info: METRIC_INFO.impressions }, sortDescFirst: true, cell: valueTrendCell('impressions', fmt) },
        { id: 'ctr', accessorKey: 'ctr', header: sourceHeader('CTR', 'gsc'), size: 140, minSize: 110, meta: { align: 'right', label: 'CTR', info: METRIC_INFO.ctr }, sortDescFirst: true, cell: valueTrendCell('ctr', fmtPct) },
        { id: 'position', accessorKey: 'position', header: sourceHeader('Pos.', 'gsc'), size: 140, minSize: 110, meta: { align: 'right', label: 'Position', info: METRIC_INFO.position }, sortDescFirst: false, cell: valueTrendCell('position', fmtPos) },
      ],
    },
    {
      id: 'ga', header: sourceGroupHeader('Google Analytics', 'ga4'),
      columns: [
        { id: 'sessions', accessorKey: 'sessions', header: sourceHeader('Sessions', 'ga4'), size: 160, minSize: 120, meta: { align: 'right', label: 'Sessions', info: METRIC_INFO.sessions }, sortDescFirst: true, cell: valueTrendCell('sessions', fmt) },
        { id: 'users', accessorKey: 'users', header: sourceHeader('Users', 'ga4'), size: 150, minSize: 110, meta: { align: 'right', label: 'Users', info: METRIC_INFO.users }, sortDescFirst: true, cell: valueTrendCell('users', fmt) },
        { id: 'conversions', accessorKey: 'conversions', header: sourceHeader('Conv.', 'ga4'), size: 150, minSize: 110, meta: { align: 'right', label: 'Conversions', info: METRIC_INFO.conversions }, sortDescFirst: true, cell: valueTrendCell('conversions', fmt) },
        { id: 'revenue', accessorKey: 'revenue', header: sourceHeader('Revenue', 'ga4'), size: 160, minSize: 120, meta: { align: 'right', label: 'Revenue', info: METRIC_INFO.revenue }, sortDescFirst: true, cell: valueTrendCell('revenue', fmtRev) },
      ],
    },
  ] as TableColumn<T>[]
}
