'use client'

import React, { useMemo, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { PageBody } from '@/components/ui/page'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ExportButton, exportToCsv } from '@/components/ui/data-table/export'
import { format, parseISO } from 'date-fns'
import Image from 'next/image'
import { botTypeStyle } from '@/lib/ai-traffic/bot-types'
import { botCategory } from '@/lib/ai-traffic/patterns'
import { statusClass, statusInfo } from '@/lib/ai-traffic/status-codes'
import { platformLogo, platformName } from '@/lib/platforms'
import { useDebounce } from 'use-debounce'
import { textHeader } from './cells'
import { aiTrafficLogQuery, trafficLogExportUrl, useTrafficFilters, DEFAULT_LOG_VIEW, type AuditLog } from './queries'

interface AuditLogsTabProps {
  workspaceSlug: string
  sampleMode: boolean
}

/** The ingest-time bot check (verify-bot.ts). Rows before it existed, and people, show a dash. */
const VERIFICATION: Record<string, { label: string; tone: 'green' | 'red' | 'gray'; hint: string }> = {
  verified: { label: 'Verified', tone: 'green', hint: 'The request came from an address its company publishes for this bot.' },
  spoofed: { label: 'Fake', tone: 'red', hint: 'The request used this bot\'s name from an address its company does not own. It is left out of every chart and count.' },
  unknown: { label: 'Unchecked', tone: 'gray', hint: 'This company publishes no way to check its bot, or the check could not finish. Counted as normal.' },
}

/**
 * Every visit, newest first, paged on the server with its true total, so pagination and Export
 * work. Keyed on slug (not the workspace id) so the table never waits on the workspace store and
 * never flashes "no traffic" first. Export streams every matching row from the server, not only
 * the page on screen.
 */
export function AuditLogsTab({ workspaceSlug, sampleMode }: AuditLogsTabProps) {
  const filters = useTrafficFilters()
  const [searchInput, setSearchInput] = useState('')
  const [search] = useDebounce(searchInput.trim(), 300)
  const [pageSize, setPageSize] = useState(DEFAULT_LOG_VIEW.pageSize)

  // The page belongs to the filters it was picked under: a filter change reads as page one in the
  // same render, so there is no extra request for the old page and no response race.
  const resetKey = [filters.platform, filters.startDate, filters.endDate, search, pageSize].join('|')
  const [paging, setPaging] = useState({ key: resetKey, page: 0 })
  const page = paging.key === resetKey ? paging.page : 0

  const q = useQuery({
    ...aiTrafficLogQuery(workspaceSlug, filters, { search, page, pageSize }, sampleMode),
    enabled: sampleMode || !!workspaceSlug,
    placeholderData: keepPreviousData,
  })
  const logs = q.data?.logs ?? []
  const totalCount = q.data?.totalCount ?? 0

  const handleExport = () => {
    if (sampleMode) {
      // Sample answers have no server rows to stream, so it exports the rows on screen.
      exportToCsv('ai-traffic-log', [
        { key: 'visited_at', label: 'Date Visited' }, { key: 'status_code', label: 'Status' }, { key: 'ip_hash', label: 'IP' },
        { key: 'page_path', label: 'Path' }, { key: 'country', label: 'Country' }, { key: 'bot_platform', label: 'Platform' },
        { key: 'bot_name', label: 'Bot' }, { key: 'bot_verification', label: 'Verified' },
      ], logs)
      return
    }
    const a = document.createElement('a')
    a.href = trafficLogExportUrl(workspaceSlug, filters, { search })
    a.click()
  }

  const columns = useMemo<ColumnDef<AuditLog, unknown>[]>(() => [
    {
      id: 'visited_at', accessorKey: 'visited_at', header: textHeader('Date Visited', 'When this request reached your site.'), enableSorting: false, enableHiding: false, size: 175, minSize: 140, meta: { label: 'Date Visited' },
      cell: ({ row }) => <span className="text-foreground-secondary whitespace-nowrap">{format(parseISO(row.original.visited_at), 'd MMM yyyy, HH:mm')}</span>,
    },
    { id: 'method', header: textHeader('Method', 'The HTTP method of the request. Only page reads are logged, so this is always GET.'), enableSorting: false, size: 90, meta: { label: 'Method' }, cell: () => <span className="text-foreground-secondary">GET</span> },
    {
      id: 'status_code', accessorKey: 'status_code', header: textHeader('Status', 'The HTTP status your server returned. Anything other than 200 means the bot did not get the page.'), enableSorting: false, size: 100, meta: { label: 'Status' },
      cell: ({ row }) => {
        const s = row.original.status_code
        const info = statusInfo(s)
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge tone={statusClass(s).tone} className="cursor-help">{s || 'N/A'}</Badge>
            </TooltipTrigger>
            <TooltipContent>
              <div className="space-y-1">
                <p className="font-semibold">{s} {info.name}: {info.meaning}</p>
                <p className="opacity-70">{info.action}</p>
              </div>
            </TooltipContent>
          </Tooltip>
        )
      },
    },
    { id: 'ip_hash', accessorKey: 'ip_hash', header: textHeader('IP', 'A salted one-way hash of the requester address, not the address itself. The same visitor hashes the same way, so you can spot repeat requests without the log holding personal data.'), enableSorting: false, size: 140, meta: { label: 'IP' }, cell: ({ row }) => <span className="font-mono text-xs text-foreground-secondary">{row.original.ip_hash || 'N/A'}</span> },
    {
      id: 'page_path', accessorKey: 'page_path', header: textHeader('Path', 'The page on your site that was requested.'), enableSorting: false, size: 240, meta: { label: 'Path' },
      cell: ({ row }) => <a href={row.original.page_url} target="_blank" rel="noopener noreferrer" className="block max-w-60 truncate text-foreground hover:text-interactive hover:underline" title={row.original.page_path}>{row.original.page_path}</a>,
    },
    { id: 'country', accessorKey: 'country', header: textHeader('Country', 'Where the request came from, based on the IP address.'), enableSorting: false, size: 130, meta: { label: 'Country' }, cell: ({ row }) => <span className="text-foreground-secondary">{row.original.country || 'N/A'}</span> },
    {
      id: 'platform', accessorKey: 'bot_platform', header: textHeader('Platform', 'The AI product this request belongs to, such as ChatGPT, Perplexity or Gemini.'), enableSorting: false, size: 160, meta: { label: 'Platform' },
      cell: ({ row }) => {
        const platform = row.original.bot_platform?.toLowerCase()
        return platform
          ? <div className="flex items-center gap-2"><Image src={platformLogo(platform)} alt={platformName(platform)} width={16} height={16} className="rounded" /><span className="text-foreground-secondary">{platformName(platform)}</span></div>
          : row.original.visitor_type === 'human' ? <span className="text-muted-foreground">Direct</span> : <span className="text-muted-foreground">Unknown</span>
      },
    },
    {
      id: 'bot_type', accessorKey: 'bot_type', header: textHeader('Bot Type', 'What the bot came for. Hover any tag to see what that type does.'), enableSorting: false, size: 150, meta: { label: 'Bot Type' },
      cell: ({ row }) => {
        const log = row.original
        // Colour always comes from the TYPE, never the platform, so one colour means one thing
        // across the table, the pie chart and the legend.
        const resolved = botTypeStyle(log.bot_type || botCategory(log.visitor_type, log.bot_name))
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge tone={resolved.tone}>{resolved.label}</Badge>
            </TooltipTrigger>
            <TooltipContent>{resolved.description}</TooltipContent>
          </Tooltip>
        )
      },
    },
    {
      id: 'verification', accessorKey: 'bot_verification', header: textHeader('Verified', 'Whether the bot is who it claims to be, checked against the IP addresses and DNS its company publishes. Fakes are left out of every chart and count.'), enableSorting: false, size: 110, meta: { label: 'Verified' },
      cell: ({ row }) => {
        const v = row.original.bot_verification
        const tag = VERIFICATION[v || '']
        if (!tag) return <span className="text-muted-foreground">--</span>
        return (
          <Tooltip>
            <TooltipTrigger asChild><Badge tone={tag.tone} className="cursor-help">{tag.label}</Badge></TooltipTrigger>
            <TooltipContent>{tag.hint}</TooltipContent>
          </Tooltip>
        )
      },
    },
    {
      id: 'bot', accessorKey: 'bot_name', header: textHeader('Bot', 'The exact bot that made the request, as it identifies itself to your server.'), enableSorting: false, size: 190, meta: { label: 'Bot' },
      cell: ({ row }) => {
        const log = row.original
        const platform = log.bot_platform?.toLowerCase()
        return log.visitor_type === 'human'
          ? (platform ? <span className="text-foreground-secondary">{log.bot_name || `${platformName(platform)} Visitor`}</span> : <span className="text-muted-foreground">Human Visitor</span>)
          : <span className="text-foreground-secondary">{log.bot_name || 'Unknown Bot'}</span>
      },
    },
  ], [])  

  return (
    <PageBody>
      <DataTable<AuditLog>
        columns={columns}
        rows={logs}
        loading={q.isLoading}
        refreshing={q.isFetching && q.isPlaceholderData}
        getRowId={(r) => r.id}
        pagination="server"
        pageSize={pageSize}
        onPageSizeChange={setPageSize}
        page={page}
        total={totalCount}
        onPageChange={(p) => setPaging({ key: resetKey, page: p })}
        pinFirstColumn
        empty={{ title: 'No traffic recorded yet', description: 'Each AI crawl and referral visit is logged here as it happens.' }}
        /*
         * No heading: the Traffic log tab already names the page, so the search takes the title's
         * place at the left of the toolbar, with Export and Columns on the right.
         */
        searchable
        searchPlaceholder="Search path…"
        onSearchChange={setSearchInput}
        // Shared ExportButton so it matches every other table.
        toolbarRight={totalCount > 0 ? <ExportButton onClick={handleExport} /> : undefined}
      />
    </PageBody>
  )
}
