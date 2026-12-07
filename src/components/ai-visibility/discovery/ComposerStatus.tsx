'use client'
/** The composer's header strip (selection and its split) and the footer's plan room and save error. */
import { CircularProgress } from '@/components/ui/circular-progress'
import { cn } from '@/lib/utils'
import { LABEL_OPTIONS, type PromptLabelKind } from '../prompts/PromptLabels'
import { roomLeft, type PromptDrafts, type PromptLimits } from './drafts'

/** "20 selected", with the total when part of the list is left out. */
export function SelectedCount({ drafts }: { drafts: PromptDrafts }) {
  const picked = drafts.savable.length
  const total = drafts.rows.filter((r) => r.text.trim()).length
  return (
    <p className="shrink-0 text-sm tabular-nums text-foreground">
      <span className="font-medium">{picked.toLocaleString()} selected</span>
      {picked !== total && <span className="text-foreground-secondary"> of {total.toLocaleString()}</span>}
    </p>
  )
}

const SHORT_LABEL: Record<string, string> = { informational: 'Info' }

/**
 * How the selection splits by branding and by intent, in one small bordered strip that updates as
 * rows are ticked. Rows still set to Automatic count as "Auto"; with nothing labelled it stays away.
 */
export function SplitSummary({ drafts }: { drafts: PromptDrafts }) {
  const picked = drafts.savable
  const group = (kind: PromptLabelKind) => {
    const counts = LABEL_OPTIONS[kind].map((o) => ({
      key: o.value,
      label: SHORT_LABEL[o.value] ?? o.label,
      title: o.label,
      n: picked.filter((r) => r[kind] === o.value).length,
    }))
    const auto = picked.filter((r) => !r[kind]).length
    if (auto === picked.length) return null
    return auto ? [...counts, { key: 'auto', label: 'Auto', title: 'Set automatically on save', n: auto }] : counts
  }
  const groups = [group('branding'), group('intent')].filter((g): g is NonNullable<typeof g> => !!g)
  if (!picked.length || !groups.length) return null

  return (
    <div
      className="flex min-w-0 items-center overflow-hidden rounded-lg border border-border text-xs whitespace-nowrap"
      aria-label="Selected prompts by branding and intent"
    >
      {groups.map((g, i) => (
        <div key={i} className={cn('flex items-center gap-2.5 px-2.5 py-1', i > 0 && 'border-l border-border')}>
          {g.map((x) => (
            <span key={x.key} className="inline-flex items-baseline gap-1" title={x.title}>
              <span className="text-muted-foreground">{x.label}</span>
              <span className={cn('font-medium tabular-nums', x.n ? 'text-foreground' : 'text-muted-foreground')}>{x.n}</span>
            </span>
          ))}
        </div>
      ))}
    </div>
  )
}

/**
 * The plan's prompt room as a ring and a line. The limit is shared by every workspace in the
 * organization, and the numbers come from /api/ai-visibility/prompt-limits, which counts them all.
 *
 * With `adding`, it reads as the plan after this selection is saved and warns when part of it will
 * not fit (the save adds what fits and skips the rest). Without, it reads as the room left.
 */
export function PlanRoom({ limits, adding, className }: {
  limits?: PromptLimits | null
  adding?: number
  className?: string
}) {
  const room = roomLeft(limits)
  if (room == null || limits?.prompt_limit == null) return null
  const limit = limits.prompt_limit
  const used = limits.current_count
  const n = adding ?? 0
  const over = n > room
  const after = Math.min(limit, used + n)
  const near = !over && after / limit >= 0.9
  const ring = (
    <CircularProgress
      value={(after / limit) * 100}
      size={16}
      strokeWidth={2.5}
      showLabel={false}
      danger={over || (adding == null && room === 0)}
      warning={near}
    />
  )

  if (adding == null) {
    return (
      <span className={cn('inline-flex items-center gap-1.5 text-sm tabular-nums text-foreground-secondary', className)}>
        {ring}
        {room === 0 ? 'Your plan is full' : `${room.toLocaleString()} left in your plan`}
      </span>
    )
  }

  return (
    <div className={cn('flex min-w-0 flex-col gap-0.5 text-sm', className)}>
      <span className="inline-flex min-w-0 items-center gap-1.5 tabular-nums text-foreground-secondary">
        {ring}
        <span className="truncate">
          {after.toLocaleString()} of {limit.toLocaleString()} used across your workspaces after adding
        </span>
      </span>
      {over && (
        <span className="truncate pl-5.5 text-danger">
          {room === 0
            ? "Your plan is full, so these won't be added."
            : `Only ${room.toLocaleString()} ${room === 1 ? 'fits' : 'fit'} your plan. The other ${(n - room).toLocaleString()} won't be added.`}
        </span>
      )}
    </div>
  )
}

/** The footer's left side: plan room after adding the selection, and a save error. */
export function ComposerStatus({ drafts, limits, error }: {
  drafts: PromptDrafts
  limits?: PromptLimits | null
  error?: string | null
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <PlanRoom limits={limits} adding={drafts.savable.length} />
      {error && <span className="truncate text-sm text-danger">{error}</span>}
    </div>
  )
}
