'use client'

/**
 * Pages's filters: one builder, chips you click to edit, and quick filters that only fill it in.
 * Every filter is field, condition, value; a metric field also has a reading (Value, Change,
 * Previous), so "citations change <= -20%" needs no second kind of filter. Rows are drafts until
 * complete (validFilter), so typing "-2" on the way to "-20" never fires a query with half a number.
 */
import * as React from 'react'
import { TrashIcon } from '@heroicons/react/24/outline'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AddFilterButton, FilterChips, FilterPanel, FilterPopover, type FilterChipItem } from '@/components/ui/filter'
import {
  MODE_LABEL, OP_LABEL, OP_SYMBOL, QUICK_FILTERS, TEXT_FIELDS, VALUELESS, allMetrics, metricDef, sourceLabel,
  fieldName, isTextFilter, opLabel, opSign, opsFor, splitField, validFilter, type Filter, type Mode, type NumericOp, type TextOp,
} from '@/lib/pages/fields'

/** A row being edited: any part may still be missing. */
interface Draft {
  id: number
  field: string
  mode: Mode
  op: string
  value: string
  value2: string
  text: string
}

let nextId = 1
/** A typed value applies after this pause, so "−20" never fires a query for "−2". */
const TYPING_PAUSE_MS = 400
const draftOf = (f: Filter): Draft => {
  if (isTextFilter(f)) return { id: nextId++, field: f.field, mode: 'value', op: f.op, value: '', value2: '', text: f.text }
  const split = splitField(f.field)!
  const shown = split.mode === 'trend' && (f.op === 'lte' || f.op === 'gte') && f.value != null ? Math.abs(f.value) : f.value
  return { id: nextId++, field: split.metric, mode: split.mode, op: f.op, value: shown?.toString() ?? '', value2: f.value2?.toString() ?? '', text: '' }
}
const filterOf = (d: Draft): Filter | null =>
  d.field === 'url' || d.field === 'folder'
    ? validFilter({ field: d.field, op: d.op, text: d.text })
    : validFilter({ field: fieldName(d.field, d.mode), op: d.op, value: signed(d), value2: d.value2 })

/** A change is typed as a positive amount ("dropped by at least 20"); a drop is stored as −20. */
function signed(d: Draft): string {
  if (d.mode !== 'trend' || d.value.trim() === '' || Number.isNaN(Number(d.value))) return d.value
  const v = Math.abs(Number(d.value))
  return String(d.op === 'lte' ? -v : d.op === 'gte' ? v : Number(d.value))
}

/** The unit a value is typed in, shown after the input and in the chip. */
function unitOf(metric: string, mode: Mode): string {
  const m = metricDef(metric)
  if (!m) return ''
  if (mode === 'trend') return m.rate ? (m.format === 'position' ? '' : 'pp') : '%'
  return m.format === 'percent' ? '%' : ''
}

const fmtNum = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 2 })).replace('-', '−')

/** How a filter reads as a chip: "Citations change ≤ −20%". */
function describe(f: Filter): { field: string; op: string; value: string } {
  if (isTextFilter(f)) {
    return { field: TEXT_FIELDS[f.field].label, op: OP_LABEL[f.op], value: f.field === 'folder' ? (f.text ? `/${f.text}` : 'Home') : f.text }
  }
  const split = splitField(f.field)!
  const m = metricDef(split.metric)!
  const field = split.mode === 'value' ? m.label : `${m.label} ${MODE_LABEL[split.mode].toLowerCase()}`
  const unit = unitOf(split.metric, split.mode)
  if (VALUELESS.has(f.op)) return { field, op: opLabel(f.op as NumericOp, split.metric, split.mode), value: '' }
  if (f.op === 'between') return { field, op: 'between', value: `${fmtNum(f.value!)}${unit} and ${fmtNum(f.value2!)}${unit}` }
  if (split.mode === 'trend' && (f.op === 'lte' || f.op === 'gte')) {
    return { field: m.label, op: opLabel(f.op, split.metric, split.mode), value: `${fmtNum(Math.abs(f.value!))}${unit}` }
  }
  return { field, op: OP_SYMBOL[f.op as NumericOp] ?? OP_LABEL[f.op as NumericOp], value: `${fmtNum(f.value!)}${unit}` }
}

function FilterRow({ draft, folders, onChange, onType, onFlush, onRemove }: {
  draft: Draft
  folders: { folder: string; pages: number }[] | null
  /** A pick: applies at once. */
  onChange: (d: Draft) => void
  /** A keystroke: applies after a pause. */
  onType: (d: Draft) => void
  /** Enter or leaving a typed field: apply what is typed now. */
  onFlush: () => void
  onRemove: () => void
}) {
  const typed = { onBlur: onFlush, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter') onFlush() } }
  const text = draft.field === 'url' || draft.field === 'folder'
  const ops: string[] = text ? [...TEXT_FIELDS[draft.field as 'url' | 'folder'].ops] : opsFor(draft.mode)
  const unit = text ? '' : unitOf(draft.field, draft.mode)

  const pickField = (field: string) => {
    const isText = field === 'url' || field === 'folder'
    const mode: Mode = isText ? 'value' : draft.mode
    const nextOps: string[] = isText ? [...TEXT_FIELDS[field as 'url' | 'folder'].ops] : opsFor(mode)
    onChange({ ...draft, field, mode, op: nextOps.includes(draft.op) ? draft.op : nextOps[0], text: isText ? draft.text : '' })
  }
  const pickMode = (mode: Mode) => {
    const nextOps: string[] = opsFor(mode)
    onChange({ ...draft, mode, op: nextOps.includes(draft.op) ? draft.op : nextOps[0] })
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-2">
      <div className="flex items-center gap-2">
        <Select value={draft.field} onValueChange={pickField}>
          <SelectTrigger size="sm" className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>Page</SelectLabel>
              <SelectItem value="url">URL</SelectItem>
              <SelectItem value="folder">Folder</SelectItem>
            </SelectGroup>
            {(['gsc', 'ga4', 'ai'] as const).map((source) => (
              <SelectGroup key={source}>
                <SelectLabel>{sourceLabel(source)}</SelectLabel>
                {allMetrics().filter((m) => m.source === source).map((m) => <SelectItem key={m.key} value={m.key}>{m.label}</SelectItem>)}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        {!text && (
          <SegmentedControl<Mode>
            size="sm"
            value={draft.mode}
            onChange={pickMode}
            options={(['value', 'trend', 'prev'] as const).map((m) => ({ value: m, label: MODE_LABEL[m] }))}
          />
        )}
        <Button variant="ghost" size="icon-sm" onClick={onRemove} aria-label="Remove filter"><TrashIcon /></Button>
      </div>
      <div className="flex items-center gap-2">
        <Select value={draft.op} onValueChange={(op) => onChange({ ...draft, op })}>
          <SelectTrigger size="sm" className="w-48 shrink-0"><SelectValue /></SelectTrigger>
          <SelectContent>
            {ops.map((o) => {
              const sign = text ? '' : opSign(o as NumericOp, draft.field, draft.mode)
              return (
                <SelectItem key={o} value={o}>
                  {text ? OP_LABEL[o as TextOp] : opLabel(o as NumericOp, draft.field, draft.mode)}
                  {sign && <span className="ml-1.5 text-xs text-muted-foreground">{sign}</span>}
                </SelectItem>
              )
            })}
          </SelectContent>
        </Select>
        {text ? (
          draft.field === 'folder' ? (
            <Select value={draft.text || '__root__'} onValueChange={(v) => onChange({ ...draft, text: v === '__root__' ? '' : v })}>
              <SelectTrigger size="sm" className="min-w-0 flex-1"><SelectValue placeholder="Pick a folder" /></SelectTrigger>
              <SelectContent>
                {(folders ?? []).map((f) => (
                  <SelectItem key={f.folder || '__root__'} value={f.folder || '__root__'}>
                    {f.folder ? `/${f.folder}` : 'Home (root pages)'} <span className="text-muted-foreground">{f.pages}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input size="sm" className="min-w-0 flex-1" placeholder="/blog/" value={draft.text} onChange={(e) => onType({ ...draft, text: e.target.value })} {...typed} />
          )
        ) : VALUELESS.has(draft.op) ? null : (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <Input size="sm" type="number" className="min-w-0 flex-1 tabular-nums" placeholder="0" value={draft.value} onChange={(e) => onType({ ...draft, value: e.target.value })} {...typed} />
            {draft.op === 'between' && (
              <>
                <span className="text-sm text-muted-foreground">and</span>
                <Input size="sm" type="number" className="min-w-0 flex-1 tabular-nums" placeholder="0" value={draft.value2} onChange={(e) => onType({ ...draft, value2: e.target.value })} {...typed} />
              </>
            )}
            {unit && <span className="w-5 shrink-0 text-sm text-muted-foreground">{unit}</span>}
          </div>
        )}
      </div>
    </div>
  )
}

export function PagesFilterBar({ filters, onChange, open, onOpenChange, folders, onNeedFolders }: {
  filters: Filter[]
  onChange: (filters: Filter[]) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  folders: { folder: string; pages: number }[] | null
  onNeedFolders: () => void
}) {
  const [drafts, setDrafts] = React.useState<Draft[]>([])

  // Opening the builder starts from what is applied; an empty builder starts with one row to fill.
  React.useEffect(() => {
    if (!open) return
    setDrafts(filters.length ? filters.map(draftOf) : [draftOf({ field: 'impressions', op: 'gte', value: undefined })])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // The applied set lives in a ref for the debounce timer, which outlives the render it was set in.
  const latest = React.useRef({ filters, onChange })
  latest.current = { filters, onChange }
  const pending = React.useRef<{ timer: ReturnType<typeof setTimeout>; drafts: Draft[] } | null>(null)

  const apply = React.useCallback((next: Draft[]) => {
    if (pending.current) { clearTimeout(pending.current.timer); pending.current = null }
    const applied = next.map(filterOf).filter((f): f is Filter => !!f)
    if (JSON.stringify(applied) !== JSON.stringify(latest.current.filters)) latest.current.onChange(applied)
  }, [])
  const flush = React.useCallback(() => { if (pending.current) apply(pending.current.drafts) }, [apply])

  const commit = (next: Draft[]) => {
    setDrafts(next)
    apply(next)
  }
  const type = (next: Draft[]) => {
    setDrafts(next)
    if (pending.current) clearTimeout(pending.current.timer)
    pending.current = { drafts: next, timer: setTimeout(() => apply(next), TYPING_PAUSE_MS) }
  }

  // Closing the builder applies whatever is typed; leaving the page drops nothing half-applied.
  React.useEffect(() => { if (!open) flush() }, [open, flush])
  React.useEffect(() => () => { if (pending.current) clearTimeout(pending.current.timer) }, [])

  React.useEffect(() => {
    if (open && drafts.some((d) => d.field === 'folder') && !folders) onNeedFolders()
  }, [open, drafts, folders, onNeedFolders])

  return (
    <FilterPopover count={filters.length} align="start" open={open} onOpenChange={onOpenChange} className="w-[34rem]">
      <FilterPanel
        empty="No filters. Add one to narrow the pages."
        actions={<AddFilterButton onClick={() => setDrafts([...drafts, draftOf({ field: 'clicks', op: 'gte', value: undefined })])} disabled={drafts.length >= 12} />}
        onClearAll={filters.length ? () => { setDrafts([]); apply([]) } : undefined}
      >
        {drafts.map((d, i) => (
          <FilterRow
            key={d.id}
            draft={d}
            folders={folders}
            onChange={(nd) => commit(drafts.map((x, idx) => (idx === i ? nd : x)))}
            onType={(nd) => type(drafts.map((x, idx) => (idx === i ? nd : x)))}
            onFlush={flush}
            onRemove={() => commit(drafts.filter((_, idx) => idx !== i))}
          />
        ))}
        {drafts.length > 1 && <p className="text-xs text-muted-foreground">A page has to match every filter.</p>}
      </FilterPanel>
    </FilterPopover>
  )
}

/**
 * The quick filters as a row of pills. Picking one adds its chips to the filter bar, where they are
 * edited or closed like any other; a pill reads as on while all of its chips are applied.
 */
export function QuickFilterPills({ onPick, active }: { onPick: (id: string) => void; active: Filter[] }) {
  const on = (q: (typeof QUICK_FILTERS)[number]) =>
    q.filters.every((f) => active.some((a) => JSON.stringify(a) === JSON.stringify(f)))
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick filters">
      {QUICK_FILTERS.map((q) => (
        <Button
          key={q.id}
          size="sm"
          variant={on(q) ? 'default' : 'dashed'}
          title={q.description}
          aria-pressed={on(q)}
          onClick={() => onPick(q.id)}
        >
          {q.label}
        </Button>
      ))}
    </div>
  )
}

/** The applied filters as chips. Clicking one opens the builder; the cross removes it. */
export function PagesChips({ filters, onChange, onEdit }: { filters: Filter[]; onChange: (f: Filter[]) => void; onEdit: () => void }) {
  const chips: FilterChipItem[] = filters.map((f, i) => {
    const d = describe(f)
    return {
      key: `${f.field}-${f.op}-${i}`,
      field: d.field,
      op: d.op,
      value: d.value || undefined,
      onRemove: () => onChange(filters.filter((_, idx) => idx !== i)),
    }
  })
  if (!chips.length) return null
  return (
    <div
      role="button"
      tabIndex={0}
      title="Click a filter to edit it"
      className="cursor-pointer"
      // A chip's own cross stops at its button; anywhere else on a chip opens the builder.
      onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) onEdit() }}
      onKeyDown={(e) => { if (e.key === 'Enter') onEdit() }}
    >
      <FilterChips chips={chips} onClearAll={() => onChange([])} />
    </div>
  )
}
