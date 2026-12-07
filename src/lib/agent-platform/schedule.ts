/**
 * Agent scheduling, the single source of truth for recurring "schedule" triggers: WHEN an agent runs.
 * A plain schedule runs the agent's own prompt; one with an instruction carries it as the brief
 * (managed in manage/agents.ts). Shared by the UI and the Inngest scheduler so the next-run math
 * lives in one place.
 */

import { OpError } from '@/lib/ops/types';
import type { Db } from '@/lib/supabase/db';
import type { Json, Tables } from '@/types/database';

export type Cadence = 'daily' | 'weekly' | 'monthly';

export type ScheduleConfig = {
  cadence?: Cadence;
  hour?: number; // 0–23 UTC
  days_of_week?: number[]; // weekly: one or more days, 0 (Sun) – 6 (Sat)
  day_of_week?: number; // legacy single-day weekly (read for back-compat)
  day_of_month?: number; // 1–28, for monthly
  /**
   * Daily only: fire every N days rather than every day, so "every other day" is expressible.
   * Absent or 1 means every day.
   */
  interval_days?: number;
  /**
   * Agent COLUMNS only: how many rows one firing works through.
   *
   * The cap is the whole safety story for a scheduled column. Without it, "daily" on a five hundred
   * row table means five hundred agent runs every morning, and the first thing anyone would do is
   * turn the feature off.
   */
  batch_size?: number;
  /**
   * Agent COLUMNS only: which rows a firing takes first, by a number, date or text column. Absent is
   * the order rows were added. Empty values go last either way.
   */
  order?: RunOrder;
};

type RunOrder = { property: string; dir: 'asc' | 'desc' };

/** An in-memory schedule row being edited in the UI (before it's persisted to agent_triggers). */
export type ScheduleDraft = {
  id?: string; // present once persisted
  cadence: Cadence;
  hour: number;
  days_of_week: number[]; // weekly: selected days (0=Sun … 6=Sat)
  day_of_month: number;
  /** Daily only: every N days. 1 is every day, which is what every existing schedule means. */
  interval_days: number;
  enabled: boolean;
  /**
   * What to do when it fires. Empty runs the agent's own instructions; text asks for that instead
   * ("every Monday, refresh the two pages that lost the most clicks"). Either way it is one of the
   * agent's schedules, listed and edited in its builder and on the Scheduled page alike.
   */
  instruction?: string | null;
};

/**
 * A schedule's instruction as it is stored, by the one rule every way of saving one follows (the
 * builder, the Scheduled page, Orchly Agent): trimmed and capped, empty is null (run the agent's own
 * instructions), and a short one is refused, since three words is a way to get a useless run every
 * morning.
 */
export function scheduleInstruction(text: string | null | undefined): string | null {
  const t = String(text ?? '').trim();
  if (!t) return null;
  if (t.length < 15) {
    throw new OpError('validation_error', 'Say what it should do each time it runs, or leave it blank to run the agent\'s own instructions.');
  }
  return t.slice(0, 4000);
}

export const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Selected weekdays for a config, normalizing legacy single `day_of_week`. Defaults to [Mon]. */
export function weekdaysOf(config: ScheduleConfig): number[] {
  if (Array.isArray(config.days_of_week) && config.days_of_week.length) {
    return [...config.days_of_week].map(Number).sort((a, b) => a - b);
  }
  if (config.day_of_week != null) return [Number(config.day_of_week)];
  return [1];
}

/** A fresh schedule with sensible defaults (weekly, Mondays, 09:00 UTC). */
export function newScheduleDraft(): ScheduleDraft {
  return { cadence: 'weekly', hour: 9, days_of_week: [1], day_of_month: 1, interval_days: 1, enabled: true };
}

/** Next fire time for a schedule (UTC). Simple/aligned: daily/weekly/monthly at an hour. */
export function computeNextRun(config: ScheduleConfig, from: Date = new Date()): Date {
  const hour = Number.isFinite(Number(config.hour)) ? Number(config.hour) : 9;
  const next = new Date(from);
  next.setUTCMinutes(0, 0, 0);
  next.setUTCHours(hour);
  const cadence = config.cadence || 'daily';
  if (cadence === 'daily') {
    // Every N days, counted from this firing rather than from a fixed epoch: a schedule edited or
    // paused resumes from when it last ran, which is what someone setting "every other day" means.
    const step = Math.max(1, Math.round(Number(config.interval_days ?? 1)));
    if (next <= from) next.setUTCDate(next.getUTCDate() + step);
  } else if (cadence === 'weekly') {
    // Soonest selected weekday at the configured hour.
    const days = new Set(weekdaysOf(config));
    let guard = 0;
    while ((!days.has(next.getUTCDay()) || next <= from) && guard++ < 8) next.setUTCDate(next.getUTCDate() + 1);
  } else if (cadence === 'monthly') {
    const dom = Number(config.day_of_month ?? 1);
    next.setUTCDate(dom);
    if (next <= from) { next.setUTCMonth(next.getUTCMonth() + 1); next.setUTCDate(dom); }
  }
  return next;
}

/** Human-readable summary, e.g. "Weekly · Mon, Thu · 09:00 UTC". */
export function summarizeSchedule(config: ScheduleConfig): string {
  const at = `${String(config.hour ?? 9).padStart(2, '0')}:00 UTC`;
  if (config.cadence === 'weekly') {
    const days = weekdaysOf(config);
    const label = days.length === 7 ? 'every day' : days.map((d) => DOW[d]).join(', ');
    return `Weekly · ${label} · ${at}`;
  }
  if (config.cadence === 'monthly') return `Monthly · day ${config.day_of_month ?? 1} · ${at}`;
  const every = Math.max(1, Math.round(Number(config.interval_days ?? 1)));
  return every > 1 ? `Every ${every} days · ${at}` : `Daily · ${at}`;
}

export function draftToConfig(d: ScheduleDraft): ScheduleConfig {
  return {
    cadence: d.cadence,
    hour: d.hour,
    days_of_week: d.days_of_week,
    day_of_month: d.day_of_month,
    // Only meaningful for daily, and only written when it is not the default, so an existing
    // schedule saved untouched comes back byte-identical.
    ...(d.cadence === 'daily' && d.interval_days > 1 ? { interval_days: d.interval_days } : {}),
  };
}

type TriggerRow = Pick<Tables<'agent_triggers'>, 'id' | 'config' | 'enabled' | 'instruction'>;

/** A trigger's stored config: what draftToConfig wrote, or nothing. */
const scheduleConfig = (config: Json | null): ScheduleConfig =>
  (config && typeof config === 'object' && !Array.isArray(config) ? config : {}) as ScheduleConfig;

function rowToDraft(row: TriggerRow): ScheduleDraft {
  const c = scheduleConfig(row.config);
  return {
    id: row.id,
    cadence: (c.cadence as Cadence) ?? 'daily',
    hour: Number.isFinite(Number(c.hour)) ? Number(c.hour) : 9,
    days_of_week: weekdaysOf(c),
    day_of_month: Number.isFinite(Number(c.day_of_month)) ? Number(c.day_of_month) : 1,
    interval_days: Math.max(1, Math.round(Number(c.interval_days ?? 1))),
    enabled: !!row.enabled,
    instruction: row.instruction ?? null,
  };
}

/**
 * Load every schedule that runs this agent, as editable drafts: the same rows the Scheduled page
 * lists for it, whether they run its own instructions or carry one of their own.
 *
 * grid_column_id must be null. A schedule belonging to an agent COLUMN lives in this table
 * with the same agent_id and the same type, and it is not the agent's: it belongs to a column in a
 * grid, is edited there, and carries fields (a batch size, a row order) this editor knows
 * nothing about. Those are loadColumnSchedules', shown beside these and changed on their grid.
 */
export async function loadSchedules(db: Db, agentId: string): Promise<ScheduleDraft[]> {
  const { data } = await db
    .from('agent_triggers')
    .select('id,config,enabled,instruction,created_at')
    .eq('agent_id', agentId)
    .eq('type', 'schedule')
    .is('grid_column_id', null)
    .order('created_at', { ascending: true });
  return (data ?? []).map(rowToDraft);
}

/** A grid column's schedule that runs this agent: shown in its builder, changed on its grid. */
export interface ColumnSchedule { id: string; summary: string; enabled: boolean; column: string; grid: string | null; gridId: string }

/**
 * The schedules on grid columns that run this agent. Read-only beside its own: so "when does it
 * run?" has its whole answer in one place, while the batch size and row order stay on the grid.
 */
export async function loadColumnSchedules(db: Db, agentId: string): Promise<ColumnSchedule[]> {
  const { data } = await db
    .from('agent_triggers')
    .select('id, config, enabled, grid_columns(label, grid_id, grids(name))')
    .eq('agent_id', agentId)
    .eq('type', 'schedule')
    .not('grid_column_id', 'is', null)
    .order('created_at', { ascending: true });
  return (data ?? []).flatMap((r) => (r.grid_columns ? [{
    id: r.id,
    summary: summarizeSchedule(scheduleConfig(r.config)),
    enabled: !!r.enabled,
    column: r.grid_columns.label,
    grid: r.grid_columns.grids?.name ?? null,
    gridId: r.grid_columns.grid_id,
  }] : []));
}

/**
 * Persist a set of schedule drafts for an agent: delete removed rows, insert new ones,
 * update changed ones. `next_run_at` is recomputed deterministically from each config.
 */
export async function reconcileAgentTriggers(
  db: Db,
  params: { workspaceId: string; agentId: string; drafts: ScheduleDraft[]; userId?: string | null },
): Promise<void> {
  const { workspaceId, agentId, drafts, userId } = params;

  /*
   * Only the agent's own schedules are reconciled against these drafts.
   *
   * A column's schedule shares the agent_id and the type, so without this filter it would be absent
   * from the drafts and therefore deleted: saving an agent in the builder would silently stop every
   * table that schedules it. Owned elsewhere means untouched here.
   */
  const { data: existing } = await db
    .from('agent_triggers')
    .select('id')
    .eq('agent_id', agentId)
    .eq('type', 'schedule')
    .is('grid_column_id', null);
  const existingIds = new Set((existing ?? []).map((r) => r.id));
  const keepIds = new Set(drafts.filter((d) => d.id).map((d) => d.id));

  // Checked before anything is written, so a bad instruction cannot leave half the list saved.
  const instructions = drafts.map((d) => scheduleInstruction(d.instruction));
  const toDelete = [...existingIds].filter((id) => !keepIds.has(id));
  if (toDelete.length) await db.from('agent_triggers').delete().in('id', toDelete);

  for (const [i, d] of drafts.entries()) {
    const config = draftToConfig(d);
    const next_run_at = computeNextRun(config).toISOString();
    const instruction = instructions[i];
    if (d.id && existingIds.has(d.id)) {
      await db.from('agent_triggers').update({ config, enabled: d.enabled, next_run_at, instruction }).eq('id', d.id);
    } else {
      await db.from('agent_triggers').insert({
        workspace_id: workspaceId,
        agent_id: agentId,
        type: 'schedule',
        config,
        enabled: d.enabled,
        next_run_at,
        instruction,
        created_by: userId ?? null,
      });
    }
  }
}
