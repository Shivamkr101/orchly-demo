'use client'
import { DocumentDuplicateIcon, ArrowTopRightOnSquareIcon, TrashIcon, PlusIcon, ArrowDownTrayIcon, DocumentTextIcon, EyeIcon, SparklesIcon, MagnifyingGlassIcon, ChatBubbleLeftIcon } from '@heroicons/react/24/outline'

import React, { useState, useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { usePageLayout } from '@/contexts/LayoutContext'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { supabase } from '@/lib/supabase'
import type { Tables } from '@/types/database'
import { toast } from '@/components/ui/toast'
import { PageBody, PageHeader } from '@/components/ui/page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/ui/field'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CheckboxField } from '@/components/ui/checkbox'
import { SegmentedControl } from '@/components/ui/segmented'
import { EmptyState } from '@/components/ui/empty-state'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { format } from 'date-fns'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'

type SharedReport = Pick<Tables<'shared_reports'>,
  'id' | 'share_token' | 'title' | 'time_period' | 'start_date' | 'end_date' | 'created_at' | 'view_count' | 'is_active' | 'included_sections' | 'report_type'>

/* `short` fits the period switch in the new-report dialog; `label` is used everywhere else. */
const TIME_PERIOD_OPTIONS = [
  { value: 'last_30_days', label: 'Last 30 days', short: '30 days' },
  { value: 'last_90_days', label: 'Last 90 days', short: '90 days' },
  { value: 'this_month', label: 'This month', short: 'This month' },
  { value: 'last_month', label: 'Last month', short: 'Last month' },
  { value: 'custom', label: 'Custom range', short: 'Custom' },
]

const SECTION_OPTIONS = [
  {
    id: 'ai_search',
    label: 'AI search',
    description: 'Visibility, mentions, citations and sentiment',
    icon: SparklesIcon,
    tone: 'purple',
  },
  {
    id: 'organic_search',
    label: 'Organic search',
    description: 'Clicks, impressions, CTR and position',
    icon: MagnifyingGlassIcon,
    tone: 'blue',
  },
  {
    id: 'social_listening',
    label: 'Social listening',
    description: 'Reddit and YouTube mentions and sentiment',
    icon: ChatBubbleLeftIcon,
    tone: 'orange',
  },
] satisfies { id: string; label: string; description: string; icon: unknown; tone: BadgeTone }[]

/** Only what the list shows and acts on. */
const REPORT_COLUMNS = 'id, share_token, title, time_period, start_date, end_date, created_at, view_count, is_active, included_sections, report_type'
/** A report being created: shown at once, its actions off until the real row (and link) arrives. */
const PENDING_PREFIX = 'pending:'
const reportsKey = (workspaceId: string | undefined) => ['shared-reports', workspaceId] as const

/** The period's start and end dates, as stored on the report. */
function periodDates(period: string, customStart: string, customEnd: string): { startDate: string | null; endDate: string | null } {
  if (period === 'custom') return { startDate: customStart, endDate: customEnd }
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const back = (days: number) => { const d = new Date(today); d.setDate(d.getDate() - days); return d }
  switch (period) {
    case 'this_month': return { startDate: format(new Date(today.getFullYear(), today.getMonth(), 1), 'yyyy-MM-dd'), endDate: format(today, 'yyyy-MM-dd') }
    case 'last_month': return { startDate: format(new Date(today.getFullYear(), today.getMonth() - 1, 1), 'yyyy-MM-dd'), endDate: format(new Date(today.getFullYear(), today.getMonth(), 0), 'yyyy-MM-dd') }
    case 'last_30_days': return { startDate: format(back(30), 'yyyy-MM-dd'), endDate: format(today, 'yyyy-MM-dd') }
    case 'last_90_days': return { startDate: format(back(90), 'yyyy-MM-dd'), endDate: format(today, 'yyyy-MM-dd') }
    default: return { startDate: null, endDate: null }
  }
}

/* Sections no longer offered for new reports, still labelled on reports that already include them. */
const RETIRED_SECTIONS: Record<string, { label: string; tone: BadgeTone }> = {
  keyword_rank: { label: 'Keyword rank', tone: 'gray' },
}

function ReportingContent() {
  const { currentWorkspace } = useWorkspaceStore()
  const workspaceId = currentWorkspace?.id
  const qc = useQueryClient()
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [selectedPeriod, setSelectedPeriod] = useState('last_30_days')
  const [customStartDate, setCustomStartDate] = useState('')
  const [customEndDate, setCustomEndDate] = useState('')
  const [reportTitle, setReportTitle] = useState('')
  const [selectedSections, setSelectedSections] = useState<string[]>(['ai_search'])
  const confirm = useConfirm()

  const reportsQuery = useQuery({
    queryKey: reportsKey(workspaceId),
    queryFn: async (): Promise<SharedReport[]> => {
      const { data, error } = await supabase
        .from('shared_reports')
        .select(REPORT_COLUMNS)
        .eq('workspace_id', workspaceId!)
        .eq('is_active', true)
        .order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
    enabled: !!workspaceId,
    staleTime: 60_000,
  })
  const reports = reportsQuery.data ?? []
  const loading = reportsQuery.isPending && !!workspaceId
  React.useEffect(() => {
    if (reportsQuery.error) toast.error('Error', { description: 'Failed to load reports' })
  }, [reportsQuery.error])

  const createReport = useMutation({
    mutationFn: async (input: { title: string | null; period: string; startDate: string | null; endDate: string | null; sections: string[] }) => {
      const organizationId = currentWorkspace?.organization_id
      if (!workspaceId || !organizationId) throw new Error('No workspace selected')
      const { data: { user } } = await supabase.auth.getUser()
      const { data, error } = await supabase
        .from('shared_reports')
        .insert({
          workspace_id: workspaceId,
          organization_id: organizationId,
          // Empty: the set_share_token trigger generates the token on insert.
          share_token: '',
          report_type: 'multi',
          time_period: input.period,
          start_date: input.startDate,
          end_date: input.endDate,
          title: input.title,
          created_by: user?.id || null,
          included_sections: input.sections,
        })
        .select(REPORT_COLUMNS)
        .single()
      if (error) throw error
      return data
    },
    // The row shows at once; its link arrives with the real row.
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: reportsKey(workspaceId) })
      const previous = qc.getQueryData<SharedReport[]>(reportsKey(workspaceId))
      const pendingId = `${PENDING_PREFIX}${Date.now()}`
      const draft: SharedReport = {
        id: pendingId, share_token: '', title: input.title, time_period: input.period, start_date: input.startDate, end_date: input.endDate,
        created_at: new Date().toISOString(), view_count: 0, is_active: true, included_sections: input.sections, report_type: 'multi',
      }
      qc.setQueryData<SharedReport[]>(reportsKey(workspaceId), (rows) => [draft, ...(rows ?? [])])
      return { previous, pendingId }
    },
    onSuccess: (row, _input, context) => {
      qc.setQueryData<SharedReport[]>(reportsKey(workspaceId), (rows) => (rows ?? []).map((r) => (r.id === context?.pendingId ? row : r)))
      toast('Report created', { description: 'Your report link is ready to share' })
      resetForm()
    },
    onError: (error, _input, context) => {
      qc.setQueryData(reportsKey(workspaceId), context?.previous)
      toast.error('Error', { description: error?.message || 'Failed to create report' })
    },
  })
  const creating = createReport.isPending

  const deleteReport = useMutation({
    mutationFn: async (reportId: string) => {
      const { error } = await supabase.from('shared_reports').update({ is_active: false }).eq('id', reportId)
      if (error) throw error
    },
    onMutate: async (reportId) => {
      await qc.cancelQueries({ queryKey: reportsKey(workspaceId) })
      const previous = qc.getQueryData<SharedReport[]>(reportsKey(workspaceId))
      qc.setQueryData<SharedReport[]>(reportsKey(workspaceId), (rows) => (rows ?? []).filter((r) => r.id !== reportId))
      return { previous }
    },
    onSuccess: () => toast('Report deleted'),
    onError: (_e, _id, context) => {
      qc.setQueryData(reportsKey(workspaceId), context?.previous)
      toast.error('Error', { description: 'Failed to delete report' })
    },
  })

  const toggleSection = (sectionId: string) => {
    setSelectedSections(prev => {
      if (prev.includes(sectionId)) {
        if (prev.length === 1) return prev
        return prev.filter(s => s !== sectionId)
      }
      return [...prev, sectionId]
    })
  }

  const resetForm = () => {
    setShowCreateForm(false)
    setReportTitle('')
    setSelectedPeriod('last_30_days')
    setCustomStartDate('')
    setCustomEndDate('')
    setSelectedSections(['ai_search'])
  }

  const handleCreateReport = () => {
    if (!workspaceId || !currentWorkspace?.organization_id) {
      toast.error('Error', { description: 'No workspace or organization found' })
      return
    }
    if (selectedSections.length === 0) {
      toast.error('Error', { description: 'Please select at least one data source' })
      return
    }
    if (selectedPeriod === 'custom' && (!customStartDate || !customEndDate)) {
      toast.error('Error', { description: 'Please select both start and end dates' })
      return
    }
    const { startDate, endDate } = periodDates(selectedPeriod, customStartDate, customEndDate)
    createReport.mutate({ title: reportTitle || null, period: selectedPeriod, startDate, endDate, sections: selectedSections })
  }

  const handleDeleteClick = async (reportId: string, title: string) => {
    const ok = await confirm({
      title: 'Delete report?',
      description: `Are you sure you want to delete "${title || 'Untitled report'}"? This action cannot be undone.`,
    })
    if (ok) deleteReport.mutate(reportId)
  }

  const getShareUrl = (token: string) => {
    if (typeof window === 'undefined') return ''
    return `${window.location.origin}/share/${token}`
  }

  const copyToClipboard = (token: string) => {
    navigator.clipboard.writeText(getShareUrl(token))
    toast('Copied!', { description: 'Report link copied to clipboard' })
  }

  const getSectionBadges = (sections: string[] | null) => {
    const secs = sections || ['ai_search']
    return secs.map(s => {
      const opt = SECTION_OPTIONS.find(o => o.id === s) ?? RETIRED_SECTIONS[s]
      if (!opt) return null
      return <Badge key={s} tone={opt.tone}>{opt.label}</Badge>
    })
  }

  const formatPeriodLabel = (period: string, startDate: string | null, endDate: string | null) => {
    if (period === 'custom' && startDate && endDate) {
      return `${format(new Date(startDate), 'MMM d')} - ${format(new Date(endDate), 'MMM d, yyyy')}`
    }
    const opt = TIME_PERIOD_OPTIONS.find(o => o.value === period)
    return opt?.label || period
  }


  const reportColumns = useMemo<ColumnDef<SharedReport, unknown>[]>(
    () => [
      {
        id: 'title', accessorKey: 'title', header: 'Report', enableHiding: false, size: 250, minSize: 170,
        meta: { label: 'Report', info: 'The report name. Anyone with the link sees this as the title of the page.' },
        cell: ({ row }) => (
          <span className="truncate text-sm font-medium text-foreground">{row.original.title || 'Untitled report'}</span>
        ),
      },
      {
        id: 'sources', header: 'Sources', size: 340, enableSorting: false,
        meta: { label: 'Sources', info: 'Which sections of your data the report includes. Only these appear to whoever opens the link.' },
        cell: ({ row }) => <div className="flex flex-wrap gap-1">{getSectionBadges(row.original.included_sections)}</div>,
      },
      {
        id: 'period', header: 'Period', size: 170, enableSorting: false,
        meta: { label: 'Period', info: 'The window the report covers. Relative ranges such as Last 30 days move with time, so the report stays current every time it is opened.' },
        cell: ({ row }) => (
          <span className="text-sm text-foreground-secondary">
            {formatPeriodLabel(row.original.time_period, row.original.start_date, row.original.end_date)}
          </span>
        ),
      },
      {
        id: 'view_count', accessorKey: 'view_count', header: 'Views', size: 100, sortDescFirst: true,
        meta: { align: 'center', label: 'Views', info: 'How many times the shared link has been opened.' },
        cell: ({ row }) => (
          <div className="flex items-center justify-center gap-1 text-sm text-muted-foreground">
            <EyeIcon className="size-4" />
            {row.original.view_count || 0}
          </div>
        ),
      },
      {
        id: 'created_at', accessorKey: 'created_at', header: 'Created', size: 130,
        meta: { align: 'right', label: 'Created', info: 'When the report link was created.' },
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{format(new Date(row.original.created_at ?? 0), 'MMM d, yyyy')}</span>
        ),
      },
      {
        id: 'actions', header: '', size: 160, enableSorting: false, enableHiding: false,
        meta: { align: 'right', label: 'Actions' },
        cell: ({ row }) => {
          const report = row.original
          // A report still being created has no link yet.
          const pending = report.id.startsWith(PENDING_PREFIX)
          return (
            <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost" size="icon" disabled={pending}
                    onClick={() => window.open(`/api/shared-reports/${report.share_token}/pdf`, '_blank')}
                  >
                    <ArrowDownTrayIcon />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Download PDF</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost" size="icon" disabled={pending}
                    onClick={() => window.open(getShareUrl(report.share_token), '_blank')}
                  >
                    <ArrowTopRightOnSquareIcon />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Open report</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" disabled={pending} onClick={() => copyToClipboard(report.share_token)}>
                    <DocumentDuplicateIcon />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Copy link</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost" size="icon" disabled={pending}
                    onClick={() => handleDeleteClick(report.id, report.title || '')}
                  >
                    <TrashIcon />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Delete report</TooltipContent>
              </Tooltip>
            </div>
          )
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )


  return (
    <div className="flex-1 overflow-auto">
      <PageBody className="mx-auto w-full max-w-6xl">
        <PageHeader
          title="Reporting"
          description="Shareable report links, built from the data you choose."
          actions={
            <Button onClick={() => setShowCreateForm(true)}>
              <PlusIcon />
              New report
            </Button>
          }
        />

        <Dialog open={showCreateForm} onOpenChange={(o) => { if (!o) resetForm() }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>New report</DialogTitle>
              <DialogDescription>A link anyone can open, with the data you pick.</DialogDescription>
            </DialogHeader>
            <DialogBody className="flex flex-col gap-5">
              <Field label="Name" htmlFor="report-title">
                <Input
                  id="report-title"
                  value={reportTitle}
                  onChange={(e) => setReportTitle(e.target.value)}
                  placeholder="Monthly performance, March"
                />
              </Field>

              <Field label="Data sources to include in the report">
                <div className="flex flex-col gap-3">
                  {SECTION_OPTIONS.map((section) => (
                    <CheckboxField
                      key={section.id}
                      checked={selectedSections.includes(section.id)}
                      onCheckedChange={() => toggleSection(section.id)}
                      icon={<section.icon />}
                      label={section.label}
                      description={section.description}
                    />
                  ))}
                </div>
              </Field>

              <Field label="Period">
                <SegmentedControl
                  value={selectedPeriod}
                  onChange={setSelectedPeriod}
                  options={TIME_PERIOD_OPTIONS.map((o) => ({ value: o.value, label: o.short }))}
                  className="self-start"
                />
              </Field>

              {selectedPeriod === 'custom' && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="From">
                    <Input type="date" value={customStartDate} onChange={(e) => setCustomStartDate(e.target.value)} />
                  </Field>
                  <Field label="To">
                    <Input type="date" value={customEndDate} onChange={(e) => setCustomEndDate(e.target.value)} />
                  </Field>
                </div>
              )}
            </DialogBody>
            <DialogFooter>
              <Button variant="secondary" onClick={resetForm}>Cancel</Button>
              <Button onClick={handleCreateReport} loading={creating}>Create report</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* DataTable draws its own border, so the list has no card wrapper. */}
        {reports.length === 0 && !loading ? (
          <EmptyState
            icon={DocumentTextIcon}
            title="No reports yet"
            description="Build one to share your AI visibility with the rest of the team."
            docs={['reports']}
            action={
              (
                <Button onClick={() => setShowCreateForm(true)} variant="secondary">
                  <PlusIcon />
                  New report
                </Button>
              )
            }
          />
        ) : (
          <DataTable<SharedReport>
            columns={reportColumns}
            rows={reports}
            loading={loading}
            getRowId={(r) => r.id}
            pagination="client"
            pageSize={10}
            enableReorder={false}
            initialSort={{ colId: 'created_at', dir: 'desc' }}
            searchable
            searchPlaceholder="Search reports"
            empty={{ title: 'No reports yet', description: 'Build one to share your AI visibility with the rest of the team.' }}
          />
        )}
      </PageBody>
    </div>
  )
}

export default function ReportingPage() {
  usePageLayout({ activeTab: 'reporting', noTopPadding: true })
  return <ReportingContent />
}
