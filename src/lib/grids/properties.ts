/**
 * Creating, editing and validating a database's columns, strictly, so a schema cannot contradict
 * itself: a key is derived once and IMMUTABLE (values are stored under it); a system property can only
 * be relabelled and hidden; an agent column maps only to properties on THIS database and never writes
 * into itself or a read-only type, because a bad mapping otherwise fails at run time in front of a user.
 */
import { PRIMARY_TYPES, READ_ONLY_TYPES, configJson, normalizeAgentConfig, type PropertyConfig, type PropertyDef, type PropertySource, type PropertyType } from './schema';
import { RUN_ORDER_TYPES, syncColumnSchedule } from './column-schedule';
import { SUBJECT_TYPES, metricFor } from './enrichment/catalog';
import { hasResolver } from './enrichment/resolvers/keys';
import type { Db } from '@/lib/supabase/db';
import type { TablesUpdate } from '@/types/database';

/** Types a user may create. The automatic ones are system-owned and seeded, never user-added. */
export const CREATABLE_TYPES: PropertyType[] = [
  'text', 'number', 'multi_select', 'status', 'date', 'person', 'checkbox',
  'url', 'email', 'phone', 'files', 'document', 'canvas', 'agent',
];

export class SchemaError extends Error {}

/** Reserved because the seeded schema and the record renderer both assume them. */
const RESERVED_KEYS = new Set(['id', 'created_at', 'updated_at', 'grid_id', 'workspace_id']);

/**
 * A stable key from a human label. Uniqueness is per database and resolved by suffixing, so two
 * columns both called "Notes" get `notes` and `notes_2` rather than one silently overwriting the
 * other's values.
 */
export function deriveKey(label: string, taken: Set<string>): string {
  const base = (label || 'field')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'field';
  if (!taken.has(base) && !RESERVED_KEYS.has(base)) return base;
  for (let i = 2; i < 500; i++) {
    const candidate = `${base}_${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new SchemaError(`could not derive a unique key from "${label}"`);
}

/** Options need stable ids for the same reason keys do: a value stores the id, not the label. */
function normalizeOptions(config: PropertyConfig): PropertyConfig {
  const withIds = (opts: PropertyConfig['options']) =>
    (opts ?? []).map((o, i) => ({
      id: o.id || (o.label || `option_${i + 1}`).toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      label: o.label ?? o.id ?? `Option ${i + 1}`,
      color: o.color,
    }));

  const out: PropertyConfig = { ...config };
  if (config.options) out.options = withIds(config.options);
  if (config.groups) out.groups = config.groups.map((g) => ({ name: g.name, options: withIds(g.options) }));
  return out;
}

interface ValidateCtx {
  db: Db;
  workspaceId: string;
  databaseId: string;
  /** The database's other properties, for mapping checks. */
  siblings: PropertyDef[];
  /** The property being edited, when this is an update. */
  selfKey?: string;
}

/**
 * Validate an agent column's config and return it in CANONICAL form. Everything it can catch here
 * is a run-time failure it prevents, and because every write funnels through this function, the
 * stored shape can never regress to the legacy flat mapping: normalizeAgentConfig folds a flat
 * payload (an old client tab, an old script) into a binding before validation, and only the
 * canonical shape leaves.
 */
async function validateAgentConfig(config: PropertyConfig, ctx: ValidateCtx): Promise<PropertyConfig> {
  const { agentId, bindings } = normalizeAgentConfig(config);

  const boundIds = Object.keys(bindings);
  if (agentId && boundIds.length && !bindings[agentId]) {
    throw new SchemaError('the default agent has no configuration on this column');
  }

  // Every bound agent must exist and be visible here. One query, not one per binding.
  const idsToCheck = [...new Set([...(agentId ? [agentId] : []), ...boundIds])];
  if (idsToCheck.length) {
    const { data } = await ctx.db
      .from('agents')
      .select('id, workspace_id')
      .in('id', idsToCheck);
    const visible = new Set(
      ((data ?? []) as { id: string; workspace_id: string | null }[])
        // workspace_id null = a prebuilt agent, shared by every workspace.
        .filter((a) => !a.workspace_id || a.workspace_id === ctx.workspaceId)
        .map((a) => a.id),
    );
    const missing = idsToCheck.find((id) => !visible.has(id));
    if (missing) throw new SchemaError('that agent does not exist in this workspace');
  }

  const byKey = new Map(ctx.siblings.map((p) => [p.key, p]));

  for (const [id, binding] of Object.entries(bindings)) {
    for (const [agentInput, propKey] of Object.entries(binding.inputs)) {
      if (!byKey.has(propKey)) {
        throw new SchemaError(`input "${agentInput}" is mapped to "${propKey}", which is not a column on this database`);
      }
    }
    for (const [agentOutput, propKey] of Object.entries(binding.outputs)) {
      const target = byKey.get(propKey);
      if (!target) {
        throw new SchemaError(`output "${agentOutput}" is mapped to "${propKey}", which is not a column on this database`);
      }
      if (propKey === ctx.selfKey) {
        throw new SchemaError('an agent column cannot write into itself');
      }
      if (READ_ONLY_TYPES.includes(target.type)) {
        throw new SchemaError(`output "${agentOutput}" targets "${propKey}", which is ${target.type} and cannot be written`);
      }
    }
    void id;
  }

  // A run order names a column of this grid that the database can sort by.
  const order = config.triggers?.schedule?.order;
  if (order) {
    const col = byKey.get(order.property);
    if (!col) throw new SchemaError(`the schedule's run order uses "${order.property}", which is not a column on this database`);
    if (!RUN_ORDER_TYPES[col.type]) throw new SchemaError(`"${col.label}" is ${col.type}; a run order uses a number, date or text column`);
    if (order.dir !== 'asc' && order.dir !== 'desc') throw new SchemaError('a run order is ascending or descending');
  }

  // Canonical out: bindings only, never the deprecated flat keys.
  return {
    ...config,
    agent_id: agentId ?? undefined,
    agents: bindings,
    inputs: undefined,
    outputs: undefined,
  };
}

/**
 * Validate an enrichment column's `source`, and return it canonically.
 *
 * Everything caught here is a run-time failure prevented. A source pointing at a metric nobody
 * implements, or reading a column that does not exist, fails on a row in front of a user at the
 * moment they press Refresh, which is the worst place to discover a typo. It is the same argument
 * that made validateAgentConfig strict, and the same checks: the referenced column must exist ON
 * THIS DATABASE, and a column may not read itself.
 */
async function validateSource(
  type: PropertyType,
  config: PropertyConfig,
  ctx: ValidateCtx,
): Promise<PropertySource | undefined> {
  const source = config.source;
  if (!source) return undefined;

  const metric = metricFor(source.metric);
  if (!metric) throw new SchemaError(`"${source.metric}" is not a data source this workspace can read`);
  if (!hasResolver(metric.resolver)) throw new SchemaError(`${metric.label} has no resolver, so it could never be filled`);

  /*
   * The column's type must be the one the metric produces. Search intent is a word and difficulty
   * is a number, and a column that disagrees with its source would coerce every fetch into a value
   * the metric does not describe, or throw on every row.
   */
  if (type !== metric.valueType) {
    throw new SchemaError(`${metric.label} produces a ${metric.valueType}, so it cannot fill a ${type} column`);
  }

  /*
   * Every field the metric declares, checked against this database. A metric may need several (an
   * email finder wants a domain, a first name and a last name), and each is validated the same way:
   * mapped, present, not this column, and of a type that can actually hold it.
   */
  const input: Record<string, string> = {};
  for (const field of metric.inputs) {
    const columnKey = source.input?.[field.kind];
    if (!columnKey) {
      if (field.optional) continue;
      throw new SchemaError(`${metric.label} needs a ${field.label}, and no column is mapped to it`);
    }
    if (columnKey === ctx.selfKey) throw new SchemaError('a column cannot read its own value as its input');

    const column = ctx.siblings.find((p) => p.key === columnKey);
    if (!column) throw new SchemaError(`"${columnKey}" is not a column on this database`);
    if (!SUBJECT_TYPES[field.kind].includes(column.type)) {
      throw new SchemaError(`"${column.label}" is ${column.type}, which cannot hold a ${field.label}`);
    }
    input[field.kind] = columnKey;
  }

  // Only params the metric declares. An unrecognised one would be stored, hashed, and silently
  // ignored by the resolver, which is a setting that looks saved and does nothing.
  const declared = new Set<string>(metric.params ?? []);
  const params: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(source.params ?? {})) {
    if (!declared.has(key)) throw new SchemaError(`${metric.label} does not take a "${key}" setting`);
    params[key] = value;
  }

  return { metric: metric.key, input, params };
}

/** Shape checks per type, run before anything is written. */
async function validateConfig(
  type: PropertyType,
  config: PropertyConfig,
  ctx: ValidateCtx,
): Promise<PropertyConfig> {
  const normalized = normalizeOptions(config ?? {});
  const source = await validateSource(type, normalized, ctx);
  const base = await validateTypeConfig(type, normalized, ctx);
  return source ? { ...base, source } : base;
}

async function validateTypeConfig(
  type: PropertyType,
  normalized: PropertyConfig,
  ctx: ValidateCtx,
): Promise<PropertyConfig> {
  switch (type) {
    case 'multi_select': {
      if (!normalized.options?.length) throw new SchemaError('a select column needs at least one option');
      const ids = normalized.options.map((o) => o.id);
      if (new Set(ids).size !== ids.length) throw new SchemaError('option ids must be unique');
      if (normalized.max !== undefined && normalized.max < 1) throw new SchemaError('max must be at least 1');
      return normalized;
    }
    case 'status': {
      if (!normalized.groups?.length) throw new SchemaError('a status column needs at least one group');
      const ids = normalized.groups.flatMap((g) => g.options.map((o) => o.id));
      if (!ids.length) throw new SchemaError('a status column needs at least one option');
      if (new Set(ids).size !== ids.length) throw new SchemaError('status option ids must be unique');
      return normalized;
    }
    case 'agent':
      return validateAgentConfig(normalized, ctx);
    case 'number': {
      // `display` belongs to the type, not to whatever fills the column: a number somebody typed
      // can be a gauge too. Anything unrecognised falls back rather than being stored, so a stale
      // client cannot save a display no renderer implements.
      const display = DISPLAYS.includes(normalized.display as string) ? normalized.display : undefined;
      return {
        format: normalized.format ?? 'plain',
        ...(normalized.currency ? { currency: normalized.currency } : {}),
        ...(display ? { display } : {}),
      };
    }
    default:
      return {};
  }
}

const DISPLAYS: string[] = ['plain', 'compact', 'currency', 'percent', 'score'];


export interface CreatePropertyInput {
  label: string;
  type: PropertyType;
  config?: PropertyConfig;
  /** Insert at a specific position; defaults to the end. */
  position?: number;
  icon?: string;
}

/** Add a column. Returns the created definition, including the key derived from the label. */
export async function createProperty(
  db: Db,
  workspaceId: string,
  databaseId: string,
  input: CreatePropertyInput,
): Promise<PropertyDef> {
  if (!CREATABLE_TYPES.includes(input.type)) throw new SchemaError(`${input.type} columns cannot be created`);
  if (!input.label?.trim()) throw new SchemaError('a column needs a name');

  const { data: existing } = await db
    .from('grid_columns')
    .select('id, key, label, type, config, icon, is_system, is_primary, position')
    .eq('grid_id', databaseId)
    .order('position');
  const siblings = (existing ?? []) as PropertyDef[];

  const key = deriveKey(input.label, new Set(siblings.map((p) => p.key)));
  const config = await validateConfig(input.type, input.config ?? {}, { db, workspaceId, databaseId, siblings, selfKey: key });
  const position = input.position ?? (siblings.at(-1)?.position ?? 0) + 1;

  const { data, error } = await db
    .from('grid_columns')
    .insert({ grid_id: databaseId, key, label: input.label.trim(), type: input.type, config: configJson(config), icon: input.icon ?? null, position })
    .select('id, key, label, type, config, icon, is_system, is_primary, position')
    .single();
  if (error) throw new SchemaError(error.message);

  const property = data as PropertyDef;
  // A schedule is part of the column, so it is created with it rather than by a second call the
  // caller could forget to make.
  await syncColumnSchedule(db, {
    propertyId: property.id,
    workspaceId,
    agentId: (config.agent_id as string) ?? null,
    config,
  });
  return property;
}

export interface UpdatePropertyInput {
  label?: string;
  config?: PropertyConfig;
  icon?: string | null;
  type?: PropertyType;
}

/**
 * Edit a column. The key never changes. A type change goes through the retype function so values are
 * converted or cleared atomically, and the counts come back so the caller can report the cost.
 */
export async function updateProperty(
  db: Db,
  workspaceId: string,
  propertyId: string,
  input: UpdatePropertyInput,
): Promise<{ property: PropertyDef; converted?: number; cleared?: number }> {
  const { data: current } = await db
    .from('grid_columns')
    .select('id, grid_id, key, label, type, config, icon, is_system, is_primary, position')
    .eq('id', propertyId)
    .maybeSingle();
  const prop = current as (PropertyDef & { grid_id: string }) | null;
  if (!prop) throw new SchemaError('property not found');

  const { data: sibRows } = await db
    .from('grid_columns')
    .select('id, key, label, type, config, icon, is_system, is_primary, position')
    .eq('grid_id', prop.grid_id)
    .order('position');
  const siblings = (sibRows ?? []) as PropertyDef[];

  const nextType = input.type ?? prop.type;
  if (input.type && input.type !== prop.type) {
    if (prop.is_system) throw new SchemaError('a system column cannot change type');
    if (!CREATABLE_TYPES.includes(input.type)) throw new SchemaError(`${input.type} is not a valid column type`);
    if (prop.is_primary && !PRIMARY_TYPES.includes(input.type)) {
      throw new SchemaError('the title column can only be text, URL, email or phone');
    }
  }

  const config = input.config !== undefined || input.type
    ? await validateConfig(nextType, input.config ?? prop.config, { db, workspaceId, databaseId: prop.grid_id, siblings, selfKey: prop.key })
    : undefined;

  let converted: number | undefined;
  let cleared: number | undefined;

  if (input.type && input.type !== prop.type) {
    const { data: res } = await db.rpc('grid_column_retype', {
      p_property_id: propertyId,
      p_new_type: input.type,
      p_new_config: configJson(config ?? {}),
    });
    const row = (res as { converted: number; cleared: number }[] | null)?.[0];
    converted = row?.converted;
    cleared = row?.cleared;
  }

  const patch: TablesUpdate<'grid_columns'> = {};
  if (input.label !== undefined) {
    if (!input.label.trim()) throw new SchemaError('a column needs a name');
    patch.label = input.label.trim();
  }
  if (input.icon !== undefined) patch.icon = input.icon;
  // Retype already wrote type+config; avoid a second write that could disagree with it.
  if (config !== undefined && !input.type) patch.config = configJson(config);

  if (Object.keys(patch).length) {
    const { error } = await db.from('grid_columns').update(patch).eq('id', propertyId);
    if (error) throw new SchemaError(error.message);
  }

  const { data: fresh } = await db
    .from('grid_columns')
    .select('id, key, label, type, config, icon, is_system, is_primary, position')
    .eq('id', propertyId)
    .single();

  const updated = fresh as PropertyDef;
  // Edited config means the schedule may have appeared, changed or gone. The trigger row follows,
  // and removing the schedule removes the trigger rather than leaving it firing.
  await syncColumnSchedule(db, {
    propertyId,
    workspaceId,
    agentId: (updated.config?.agent_id as string) ?? null,
    config: updated.config,
  });

  return { property: updated, converted, cleared };
}

/** Delete a column and purge its values, atomically. System columns are refused by the function. */
export async function deleteProperty(
  db: Db,
  propertyId: string,
): Promise<{ key: string; recordsTouched: number }> {
  const { data, error } = await db.rpc('grid_column_delete', { p_property_id: propertyId });
  if (error) throw new SchemaError(error.message);
  const row = (data as { deleted_key: string; records_touched: number }[] | null)?.[0];
  return { key: row?.deleted_key ?? '', recordsTouched: Number(row?.records_touched ?? 0) };
}

/** Reorder columns in one statement, so a drag never leaves two claiming the same position. */
export async function reorderProperties(
  db: Db,
  databaseId: string,
  keys: string[],
): Promise<void> {
  const { error } = await db.rpc('grid_columns_reorder', { p_grid_id: databaseId, p_keys: keys });
  if (error) throw new SchemaError(error.message);
}
