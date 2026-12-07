/**
 * Keeps an agent column's trigger row in step with its config. The config is the source of truth
 * (the drawer edits it); the trigger row exists so the scheduler can ask "what is due" against an
 * index without opening every column's jsonb. A reconcile, not a second store: make the trigger match,
 * and remove it when the config schedules nothing.
 */
import { computeNextRun, type ScheduleConfig } from '@/lib/agent-platform/schedule';
import { normalizeAgentConfig, type PropertyConfig } from './schema';
import type { Db } from '@/lib/supabase/db';

/** The schedule as the scheduler needs it, or null when the column is manual-only. */
function scheduleOf(config: PropertyConfig): ScheduleConfig | null {
  const s = config?.triggers?.schedule;
  if (!s || s.enabled === false) return null;
  // A legacy date-property schedule carries no cadence and is not a recurring run.
  if (!s.cadence) return null;
  return {
    cadence: s.cadence,
    hour: s.hour ?? 9,
    days_of_week: s.days_of_week,
    day_of_month: s.day_of_month,
    interval_days: s.interval_days,
    batch_size: Math.max(1, Math.round(Number(s.batch_size ?? 1))),
    ...(s.order?.property ? { order: { property: s.order.property, dir: s.order.dir === 'desc' ? 'desc' : 'asc' } } : {}),
  };
}

/** Column types a schedule can order rows by, and how the database compares them. */
export const RUN_ORDER_TYPES: Partial<Record<string, 'number' | 'date' | 'text'>> = {
  number: 'number', date: 'date', text: 'text',
};

/**
 * What records_pending_for_column needs beyond the table and column: the run order resolved to a
 * column type, and the columns the default agent's required inputs read, so a row missing one is
 * skipped instead of using up a scheduled slot. Read from the column's config, the source of truth.
 */
export async function pendingRowArgs(
  db: Db,
  prop: { grid_id: string; config: PropertyConfig },
): Promise<Record<string, unknown>> {
  const { agentId, bindings } = normalizeAgentConfig(prop.config);
  const order = prop.config?.triggers?.schedule?.order;

  const [{ data: cols }, { data: agent }] = await Promise.all([
    order?.property
      ? db.from('grid_columns').select('key, type').eq('grid_id', prop.grid_id).eq('key', order.property)
      : Promise.resolve({ data: [] as { key: string; type: string }[] }),
    agentId
      ? db.from('agents').select('input_schema').eq('id', agentId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const orderType = order ? RUN_ORDER_TYPES[((cols ?? []) as { type: string }[])[0]?.type ?? ''] : undefined;
  const inputs = agentId ? bindings[agentId]?.inputs ?? {} : {};
  const schema = (Array.isArray((agent as { input_schema?: unknown } | null)?.input_schema)
    ? (agent as { input_schema: { key: string; required?: boolean }[] }).input_schema
    : []);
  const required = schema.filter((f) => f.required && inputs[f.key]).map((f) => inputs[f.key]);

  return {
    ...(order && orderType ? { p_order_key: order.property, p_order_type: orderType, p_order_dir: order.dir === 'desc' ? 'desc' : 'asc' } : {}),
    ...(agentId ? { p_agent_id: agentId, p_required: required } : {}),
  };
}

/**
 * Point a trigger at this column, or take it away.
 *
 * next_run_at is only recomputed when the timing actually changed. Renaming a column or remapping an
 * input would otherwise push the next run forward every time it was saved, and a schedule that
 * never quite fires because someone keeps editing the column is the worst kind of bug: nothing is
 * broken and nothing happens.
 */
export async function syncColumnSchedule(
  db: Db,
  { propertyId, workspaceId, agentId, config, createdBy }: {
    propertyId: string;
    workspaceId: string;
    agentId: string | null;
    config: PropertyConfig;
    createdBy?: string | null;
  },
): Promise<void> {
  const schedule = scheduleOf(config);

  const { data: existingRow } = await db
    .from('agent_triggers')
    .select('id, config, enabled, next_run_at')
    .eq('grid_column_id', propertyId)
    .maybeSingle();
  const existing = existingRow as
    | { id: string; config: ScheduleConfig; enabled: boolean; next_run_at: string | null }
    | null;

  if (!schedule || !agentId) {
    if (existing) await db.from('agent_triggers').delete().eq('id', existing.id);
    return;
  }

  const timingChanged = !existing
    || existing.config?.cadence !== schedule.cadence
    || existing.config?.hour !== schedule.hour
    || existing.config?.interval_days !== schedule.interval_days
    || JSON.stringify(existing.config?.days_of_week ?? []) !== JSON.stringify(schedule.days_of_week ?? [])
    || existing.config?.day_of_month !== schedule.day_of_month
    || !existing.enabled
    || !existing.next_run_at;

  const row = {
    workspace_id: workspaceId,
    agent_id: agentId,
    grid_column_id: propertyId,
    type: 'schedule',
    config: schedule,
    enabled: true,
    ...(timingChanged ? { next_run_at: computeNextRun(schedule).toISOString() } : {}),
  };

  if (existing) await db.from('agent_triggers').update(row).eq('id', existing.id);
  else await db.from('agent_triggers').insert({ ...row, created_by: createdBy ?? null });
}
