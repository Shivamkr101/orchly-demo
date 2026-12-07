'use client'
import { ArrowDownTrayIcon, ExclamationTriangleIcon, XCircleIcon } from '@heroicons/react/24/outline'

/**
 * "Import CSV": pick or drop a file (or download the template first), see what was read and any
 * row-level problems, then review the rows in the PromptComposer and add them. Parsing and checks
 * run in the browser (./csv); only the final batch is sent.
 */

import React, { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { DropZone } from '@/components/ui/drop-zone'
import { BASE_PLATFORMS } from '@/lib/entitlements/platforms'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { usePromptList, useTopics } from '@/hooks/useAIVisibilityData'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { cn } from '@/lib/utils'
import type { Market } from '@/lib/prompt-discovery/types'
import { COMPOSER_DIALOG_CLASS, ComposerStatus, PromptComposer, useGuardedClose } from './PromptComposer'
import {
  MAX_CSV_BYTES, MAX_CSV_ROWS, PROMPT_MAX, PROMPT_MIN, TAG_MAX, importCsv, parseCsv, templateCsv,
  type CsvImport, type CsvIssue, type TrackedPrompt,
} from './csv'
import { defaultMarketOf, plural, usePromptDrafts, usePromptLimits, useSaveDrafts, type ExistingTopic } from './drafts'

const COLUMN_HELP: { name: string; help: string }[] = [
  { name: 'prompt', help: `Required. The question, as a buyer would ask it. ${PROMPT_MIN} to ${PROMPT_MAX} characters.` },
  { name: 'topic', help: 'Required. A topic you track, or a new one to create.' },
  { name: 'country', help: 'A code such as US or GB, or a name such as United Kingdom. Blank uses your default market.' },
  { name: 'intent', help: 'Informational, commercial or transactional. Blank is set automatically.' },
  { name: 'branding', help: 'Branded or non-branded. Blank is set automatically.' },
  { name: 'tags', help: `Separate with ; or |. Up to ${TAG_MAX} characters each. New tags are created.` },
  { name: 'models', help: 'Separate with ; such as ChatGPT;Perplexity. Blank uses every model in your plan.' },
]

export function ImportCsvDialog({ open, onOpenChange, onAdded }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdded?: () => void
}) {
  const currentWorkspace = useWorkspaceStore((s) => s.currentWorkspace)
  const workspaceId = currentWorkspace?.id ?? ''
  const market = defaultMarketOf(currentWorkspace)
  const { data: limits } = usePromptLimits(workspaceId, open)
  const { data: topicsData } = useTopics(open ? workspaceId : '')
  const existing = (topicsData?.data ?? []) as ExistingTopic[]
  const allowedModels = limits?.allowed_models ?? [...BASE_PLATFORMS]
  // What the workspace already tracks, so the file's copies of it are caught before review.
  const { data: promptsData } = usePromptList(workspaceId, open)
  const tracked = useMemo<TrackedPrompt[]>(
    () => ((promptsData?.data ?? []) as { prompt_text?: string; topic_id?: string | null; country?: string | null }[])
      .filter((p) => p.prompt_text)
      .map((p) => ({ text: p.prompt_text!, topicId: p.topic_id, country: p.country })),
    [promptsData],
  )

  const [step, setStep] = useState<'file' | 'review'>('file')
  const [fileName, setFileName] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [fatal, setFatal] = useState<CsvIssue[] | null>(null)
  const [parsed, setParsed] = useState<CsvImport | null>(null)
  const drafts = usePromptDrafts()
  const { save, saving, error, setError } = useSaveDrafts(workspaceId)

  useEffect(() => {
    if (!open) return
    setStep('file'); setFileName(null); setFatal(null); setParsed(null); setError(null)
    drafts.reset({ topics: [], rows: [] })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // The template as a download link, made here so it needs no route.
  const templateUrl = useMemo(() => {
    if (!open || typeof window === 'undefined') return null
    return URL.createObjectURL(new Blob([templateCsv()], { type: 'text/csv;charset=utf-8' }))
  }, [open])
  useEffect(() => () => { if (templateUrl) URL.revokeObjectURL(templateUrl) }, [templateUrl])

  const markets = useMemo<Market[]>(() => {
    const extra = [...new Set(drafts.rows.map((r) => r.country))].filter((c) => c !== market.country)
    return [market, ...extra.map((country) => ({ country, language: market.language }))]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.rows, market.country])

  const review = (result: CsvImport) => {
    drafts.reset(result.drafts)
    setStep('review')
  }

  const onFiles = async (files: File[]) => {
    const file = files[0]
    if (!file) return
    setFileName(file.name)
    setFatal(null)
    setParsed(null)
    const mb = (file.size / 1024 / 1024).toFixed(1)
    if (file.size > MAX_CSV_BYTES) { setFatal([{ line: 1, level: 'error', message: `This file is ${mb} MB. Files up to ${MAX_CSV_BYTES / 1024 / 1024} MB.` }]); return }
    if (!/\.(csv|txt|tsv)$/i.test(file.name) && file.type && !/csv|text/.test(file.type)) {
      setFatal([{ line: 1, level: 'error', message: 'That is not a CSV file. In Excel or Google Sheets, save or download it as CSV.' }])
      return
    }
    setReading(true)
    try {
      const text = await file.text()
      // A spreadsheet renamed to .csv reads as binary.
      if (text.slice(0, 2000).includes('\u0000')) {
        setFatal([{ line: 1, level: 'error', message: 'That looks like a spreadsheet, not CSV. Save it as CSV (UTF-8) and try again.' }])
        return
      }
      const out = importCsv(parseCsv(text), { existing, defaultCountry: market.country, allowedModels, tracked })
      if (Array.isArray(out)) { setFatal(out); return }
      if (!out.drafts.rows.length) {
        setFatal([{ line: 1, level: 'error', message: 'None of the rows can be imported. See why below.' }, ...out.issues])
        return
      }
      // A clean file goes straight to review; one with problems stops to show them.
      if (!out.issues.length) review(out)
      else setParsed(out)
    } catch {
      setFatal([{ line: 1, level: 'error', message: 'Could not read that file. Save it as CSV (UTF-8) and try again.' }])
    } finally {
      setReading(false)
    }
  }

  const count = drafts.savable.length
  const requestOpenChange = useGuardedClose(onOpenChange, { dirty: step === 'review', busy: saving, count })

  const onSave = async () => {
    if (!(await save(drafts))) return
    onAdded?.()
    onOpenChange(false)
  }

  const issues = fatal ?? parsed?.issues ?? []

  return (
    <Dialog open={open} onOpenChange={(v) => void requestOpenChange(v)}>
      <DialogContent
        size={step === 'review' ? '2xl' : 'lg'}
        height={step === 'review' ? 'fill' : 'auto'}
        className={cn(step === 'review' && COMPOSER_DIALOG_CLASS)}
        aria-describedby={undefined}
        onEscapeKeyDown={(e) => { if ((e.target as HTMLElement | null)?.closest?.('[data-inline-edit]')) e.preventDefault() }}
      >
        <DialogHeader>
          <DialogTitle>{step === 'review' ? 'Review imported prompts' : 'Import prompts from CSV'}</DialogTitle>
        </DialogHeader>

        <DialogBody className={cn(step === 'review' && 'flex flex-col overflow-hidden')}>
          {step === 'file' ? (
            <div className="flex flex-col gap-5 pb-1">
              <DropZone
                accept=".csv,text/csv"
                onFiles={(f) => void onFiles(f)}
                busy={reading}
                compact={!!fileName}
                title={fileName ? `${fileName}. Drop another to replace it` : 'Drop a CSV file here, or click to pick one'}
                description={`One prompt per row. Up to ${MAX_CSV_ROWS.toLocaleString()} rows and ${MAX_CSV_BYTES / 1024 / 1024} MB.`}
              />

              {parsed && <ImportSummary result={parsed} />}

              {issues.length > 0 && <IssueList key={`${fileName}-${issues.length}`} issues={issues} fatal={!!fatal} />}

              {!parsed && (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="heading-section">Columns</h3>
                    {templateUrl && (
                      <Button variant="secondary" size="sm" asChild>
                        <a href={templateUrl} download="orchly-prompts-template.csv">
                          <ArrowDownTrayIcon />
                          Download template
                        </a>
                      </Button>
                    )}
                  </div>
                  <dl className="grid grid-cols-[6.5rem_1fr] gap-x-4 gap-y-1.5 text-sm">
                    {COLUMN_HELP.map((c) => (
                      <React.Fragment key={c.name}>
                        <dt className="font-mono text-xs leading-5 text-foreground">{c.name}</dt>
                        <dd className="text-foreground-secondary">{c.help}</dd>
                      </React.Fragment>
                    ))}
                  </dl>
                </div>
              )}
            </div>
          ) : (
            <PromptComposer
              drafts={drafts}
              workspaceId={workspaceId}
              markets={markets}
              allowedModels={allowedModels}
            />
          )}
        </DialogBody>

        <DialogFooter className="justify-between">
          <div className="min-w-0">
            {step === 'review' && <ComposerStatus drafts={drafts} limits={limits} error={error} />}
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            {step === 'review' ? (
              <>
                <Button variant="secondary" onClick={() => setStep('file')} disabled={saving}>Back</Button>
                <Button onClick={() => void onSave()} loading={saving} disabled={!count}>
                  {count ? `Add ${plural(count, 'prompt')}` : 'Add prompts'}
                </Button>
              </>
            ) : (
              <>
                <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
                <Button onClick={() => parsed && review(parsed)} disabled={!parsed}>
                  {parsed ? `Continue with ${plural(parsed.drafts.rows.length, 'prompt')}` : 'Review'}
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ImportSummary({ result }: { result: CsvImport }) {
  const notes = result.issues.filter((i) => i.level === 'warning').length
  return (
    <div className="grid grid-cols-3 overflow-hidden rounded-xl border border-border">
      {[
        { label: 'Ready to review', value: result.drafts.rows.length, tone: 'text-foreground' },
        { label: 'Skipped', value: result.skipped, tone: result.skipped ? 'text-danger' : 'text-foreground' },
        { label: 'Notes', value: notes, tone: notes ? 'text-warning' : 'text-foreground' },
      ].map((s) => (
        <div key={s.label} className="flex flex-col gap-0.5 border-r border-border px-4 py-3 last:border-r-0">
          <span className="text-xs text-foreground-secondary">{s.label}</span>
          <span className={cn('text-lg tabular-nums', s.tone)}>{s.value.toLocaleString()}</span>
        </div>
      ))}
    </div>
  )
}

const MAX_SHOWN = 300

function IssueList({ issues, fatal }: { issues: CsvIssue[]; fatal: boolean }) {
  const errors = issues.filter((i) => i.level === 'error')
  const warnings = issues.filter((i) => i.level === 'warning')
  const [view, setView] = useState<'error' | 'warning'>(errors.length ? 'error' : 'warning')
  const list = (view === 'error' ? errors : warnings)
  const both = errors.length > 0 && warnings.length > 0

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        {both ? (
          <Tabs value={view} onValueChange={(v) => setView(v as 'error' | 'warning')}>
            <TabsList variant="secondary">
              <TabsTrigger value="error" count={errors.length}>{fatal ? 'Problems' : 'Skipped'}</TabsTrigger>
              <TabsTrigger value="warning" count={warnings.length}>Notes</TabsTrigger>
            </TabsList>
          </Tabs>
        ) : (
          <h3 className="heading-section">
            {errors.length ? (fatal ? 'Problems' : `Skipped (${errors.length.toLocaleString()})`) : `Notes (${warnings.length.toLocaleString()})`}
          </h3>
        )}
        <span className="text-xs text-muted-foreground">
          {view === 'error' ? (fatal ? 'Fix these and drop the file again' : 'Not imported') : 'Imported, with these changes'}
        </span>
      </div>
      <ul className="max-h-60 overflow-y-auto rounded-xl border border-border">
        {list.slice(0, MAX_SHOWN).map((i, n) => (
          <li key={n} className="flex items-start gap-2.5 border-b border-border px-3 py-2 text-sm last:border-b-0">
            {i.level === 'error'
              ? <XCircleIcon className="mt-0.5 size-4 shrink-0 text-danger" />
              : <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" />}
            <span className="w-16 shrink-0 text-xs leading-5 tabular-nums text-muted-foreground">Line {i.line}</span>
            <span className="min-w-0 flex-1 text-foreground">{i.message}</span>
          </li>
        ))}
        {list.length > MAX_SHOWN && (
          <li className="px-3 py-2 text-sm text-muted-foreground">And {(list.length - MAX_SHOWN).toLocaleString()} more</li>
        )}
      </ul>
    </div>
  )
}
