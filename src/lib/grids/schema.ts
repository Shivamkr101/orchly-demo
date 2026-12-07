/**
 * Property types, and the ONE place a property value is validated before it is stored. Values live in
 * one jsonb column that accepts {"search_volume": "1,200"} as happily as 1200, and a number stored as
 * text sorts and filters wrongly with no error. So every write goes through coerceValue() and no route
 * writes `records.properties` directly.
 */
import type { Json } from '@/types/database';

export type PropertyType =
  | 'text' | 'number' | 'multi_select' | 'status' | 'date' | 'person' | 'checkbox'
  | 'url' | 'email' | 'phone' | 'files' | 'document' | 'canvas' | 'agent'
  | 'created_time' | 'created_by' | 'last_edited_time' | 'last_edited_by';

/**
 * What the title column may be. It names the row on every card, drawer and agent prompt, which all
 * read it as one string, so only single-text types qualify: a table of pages can title its rows by
 * URL, but not by a checkbox.
 */
export const PRIMARY_TYPES: PropertyType[] = ['text', 'url', 'email', 'phone'];

export interface SelectOption { id: string; label: string; color?: string }
interface StatusGroup { name: string; options: SelectOption[] }

/**
 * How ONE agent is wired to a column's row: which columns feed its inputs, which receive its
 * outputs. Keys on the left are the agent's own names (input_schema / output_schema); values are
 * column keys on the same database.
 */
export interface AgentBinding {
  inputs: Record<string, string>;
  outputs: Record<string, string>;
}

/**
 * Where a column's values come from, when a data provider fills it rather than a person.
 *
 * Deliberately NOT a property type. The value is an ordinary number (or text, or date), so the
 * column keeps its type and everything already built for that type keeps working: coerceValue,
 * gt/lt filters, sorting as maths, board grouping, the content brief, an agent reading it as an
 * input. A `provider` type would have meant a new arm in every one of those switches, each
 * re-implementing what `number` already does, and the first thing to break would have been filters.
 */
export interface PropertySource {
  /** A key in the enrichment metric catalog. Decides the provider, the fetch and the TTL. */
  metric: string;
  /** subject name -> the key of the column on this database that holds it. Same shape as an
      AgentBinding's inputs, and validated the same way. */
  input: Record<string, string>;
  /** Metric-declared params. 'auto' resolves per workspace (e.g. the market). */
  params?: Record<string, string | number>;
}

export interface PropertyConfig {
  options?: SelectOption[];
  groups?: StatusGroup[];
  max?: number;
  format?: 'plain' | 'percent' | 'currency' | 'duration';
  currency?: string;
  /**
   * How a number should read: a gauge for a 0-100 score, compact for a large count, and so on.
   * Belongs to the TYPE, so a column somebody made by hand can be a gauge too. `format` above stays
   * for the currency/percent cases that predate this.
   */
  display?: 'plain' | 'compact' | 'currency' | 'percent' | 'score';
  /** Present on an enrichment column, absent on every other. */
  source?: PropertySource;
  /*
   * Agent column. The DEFAULT agent (for rows that do not name their own) plus a binding per agent
   * that may run here. A row resolves: cell.agent_id ?? agent_id → agents[that id].
   *
   * Bindings are per agent because a flat {input: column} map is secretly a union across every
   * agent the column serves, and a union has no owner: the drawer edits one agent's view of it and
   * silently deletes the rest (measured: one Save stripped page_url and stopped 137 refresh rows).
   * With a binding per agent, editing one agent's wiring can only touch that agent's wiring.
   */
  agent_id?: string;
  agents?: Record<string, AgentBinding>;
  /** @deprecated Legacy flat mapping. Read only by normalizeAgentConfig, never written. */
  inputs?: Record<string, string>;
  /** @deprecated Legacy flat mapping. Read only by normalizeAgentConfig, never written. */
  outputs?: Record<string, string>;
  triggers?: {
    manual?: boolean;
    /**
     * A recurring run over ROWS. Cadence and hour are the same shape agent schedules use, so one
     * computeNextRun serves both. `batch_size` is what makes it safe: a firing works through that
     * many rows and stops.
     */
    schedule?: {
      cadence?: 'daily' | 'weekly' | 'monthly';
      hour?: number;
      days_of_week?: number[];
      day_of_month?: number;
      interval_days?: number;
      batch_size?: number;
      /** Which rows a firing takes first (a number, date or text column); absent is the order added. */
      order?: { property: string; dir: 'asc' | 'desc' };
      enabled?: boolean;
      /** Legacy: a date column that drove the run. Unused by the cadence schedule. */
      property?: string;
    };
  };
}

export interface PropertyDef {
  id: string;
  key: string;
  label: string;
  type: PropertyType;
  config: PropertyConfig;
  icon: string | null;
  is_system: boolean;
  is_primary: boolean;
  position: number;
}

/** Types the user never edits directly; the system owns their value. */
export const READ_ONLY_TYPES: PropertyType[] = [
  'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'agent',
];

/*
 * Agent-column config, canonically
 *
 * The stored shape is {agent_id, agents: {uuid: {inputs, outputs}}, triggers}. Everything below is
 * the ONE place that shape is interpreted, so a caller can never read the mapping a different way
 * than the run does. The legacy flat shape ({agent_id, inputs, outputs}) is folded into a single
 * binding here at the boundary; nothing downstream ever sees it.
 */

/** Canonical view of an agent column's config. Tolerates the legacy flat shape by folding it in. */
/**
 * A column config as the JSON column stores it. The config is plain JSON by construction (options,
 * bindings, triggers: strings, numbers, arrays and objects), which the interface cannot state.
 */
export function configJson(config: PropertyConfig): { [key: string]: Json | undefined } {
  return config as { [key: string]: Json | undefined };
}

export function normalizeAgentConfig(config: PropertyConfig | null | undefined): {
  agentId: string | null;
  bindings: Record<string, AgentBinding>;
} {
  const cfg = config ?? {};
  const agentId = cfg.agent_id ? String(cfg.agent_id) : null;
  const bindings: Record<string, AgentBinding> = {};

  for (const [id, b] of Object.entries(cfg.agents ?? {})) {
    if (!id) continue;
    bindings[id] = { inputs: { ...(b?.inputs ?? {}) }, outputs: { ...(b?.outputs ?? {}) } };
  }

  // Legacy flat shape: the mapping belonged to the default agent, so that is where it folds.
  if (agentId && !bindings[agentId] && (cfg.inputs || cfg.outputs)) {
    bindings[agentId] = { inputs: { ...(cfg.inputs ?? {}) }, outputs: { ...(cfg.outputs ?? {}) } };
  }

  return { agentId, bindings };
}

/** The binding a specific row runs with, or null when its agent is not configured on this column. */
export function agentBindingFor(
  config: PropertyConfig | null | undefined,
  rowAgentId: string | null | undefined,
): AgentBinding | null {
  const { agentId, bindings } = normalizeAgentConfig(config);
  const id = rowAgentId ?? agentId;
  if (!id) return null;
  return bindings[id] ?? null;
}

/** Agents configured on this column, default first — what the Add dialog offers and the drawer lists. */
export function boundAgentIds(config: PropertyConfig | null | undefined): string[] {
  const { agentId, bindings } = normalizeAgentConfig(config);
  const ids = Object.keys(bindings);
  if (agentId && ids.includes(agentId)) return [agentId, ...ids.filter((id) => id !== agentId)];
  return ids;
}

/** Every option a status/multi_select property allows, with the label a person sees. */
export function optionEntries(p: PropertyDef): { id: string; label: string }[] {
  const opts = p.type === 'status'
    ? (p.config.groups ?? []).flatMap((g) => g.options)
    : (p.config.options ?? []);
  return opts.map((o) => ({ id: o.id, label: (o as { label?: string }).label ?? o.id }));
}

/** Every option id a status/multi_select property allows. */
export function optionIds(p: PropertyDef): string[] {
  return optionEntries(p).map((o) => o.id);
}

/** Case, spacing and punctuation removed, so "To Do", "to_do" and "todo" compare equal. */
const optionKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * The option a written value means, or null.
 *
 * Exact id first, then the label, then both with case and punctuation ignored. A model writes the
 * label it sees on the board ("To Do", "In progress"), and we store ids ("todo", "doing"); a throw
 * on that difference escapes as a stream error and the model burns a whole step re-typing its
 * arguments. Every neighbouring type in coerceValue already coerces this
 * generously: "1,200" is a number and "yes" is a checkbox. There is no ambiguity to protect here,
 * because two options that collapse to the same key could not be told apart on screen either.
 */
export function matchOption(p: PropertyDef, raw: string): string | null {
  const entries = optionEntries(p);
  if (!entries.length) return null;
  const exact = entries.find((o) => o.id === raw);
  if (exact) return exact.id;
  const key = optionKey(raw);
  const loose = entries.find((o) => optionKey(o.id) === key || optionKey(o.label) === key);
  return loose ? loose.id : null;
}

/** "todo (To do), doing (In progress)", for an error the model can act on. */
const optionList = (p: PropertyDef) =>
  optionEntries(p).map((o) => (optionKey(o.id) === optionKey(o.label) ? o.id : `${o.id} (${o.label})`)).join(', ');

export class PropertyValueError extends Error {
  constructor(public key: string, message: string) {
    super(`${key}: ${message}`);
  }
}

const isBlank = (v: unknown) => v === null || v === undefined || v === '';

/**
 * Coerce and validate one value for one property. Returns the value to store, or undefined to mean
 * "clear it". Throws PropertyValueError when the input cannot be honestly represented, rather than
 * silently storing something the type does not describe.
 */
export function coerceValue(p: PropertyDef, raw: unknown): unknown | undefined {
  if (isBlank(raw)) return undefined;

  switch (p.type) {
    case 'text':
    case 'phone':
      return String(raw);

    case 'url':
    case 'email': {
      const s = String(raw).trim();
      if (p.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) throw new PropertyValueError(p.key, 'not an email address');
      return s;
    }

    case 'number': {
      // Accept "1,200" and "1 200" from a paste or an import, but store a real number. This is the
      // whole reason this function exists.
      const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[\s,]/g, ''));
      if (!Number.isFinite(n)) throw new PropertyValueError(p.key, `${JSON.stringify(raw)} is not a number`);
      return n;
    }

    case 'checkbox':
      if (typeof raw === 'boolean') return raw;
      return ['true', '1', 'yes', 'on'].includes(String(raw).toLowerCase());

    case 'date': {
      // Stored as an ISO string (or {start,end}); a Date object would not survive jsonb intact.
      if (typeof raw === 'object' && raw !== null && 'start' in raw) return raw;
      const d = new Date(String(raw));
      if (Number.isNaN(d.getTime())) throw new PropertyValueError(p.key, `${JSON.stringify(raw)} is not a date`);
      return d.toISOString();
    }

    case 'status': {
      const s = String(raw);
      if (!optionEntries(p).length) return s;
      const id = matchOption(p, s);
      if (!id) throw new PropertyValueError(p.key, `"${s}" is not one of ${optionList(p)}`);
      return id;
    }

    case 'multi_select': {
      const given = (Array.isArray(raw) ? raw : [raw]).map(String).filter(Boolean);
      const arr = optionEntries(p).length
        ? given.map((v) => {
            const id = matchOption(p, v);
            if (!id) throw new PropertyValueError(p.key, `"${v}" is not one of ${optionList(p)}`);
            return id;
          })
        : given;
      const max = p.config.max;
      if (max && arr.length > max) throw new PropertyValueError(p.key, `takes at most ${max} value${max === 1 ? '' : 's'}`);
      // max:1 is how a single-choice field is expressed, and it reads better stored as a scalar.
      return max === 1 ? arr[0] : arr;
    }

    case 'person':
      return (Array.isArray(raw) ? raw : [raw]).map(String);

    case 'files':
      return Array.isArray(raw) ? raw : [raw];

    /*
     * A document column holds document IDS, never the prose.
     *
     * The writing lives in `documents`, which is where the editor, the word count, the status and
     * the publish path already are. Copying the markdown into a record would fork the same article
     * into two places that immediately disagree, and a grid cell is not where anyone reads eight
     * hundred words. An agent's save_document returns an id, so an agent column mapping
     * documentId to this column stores exactly what the id is for.
     */
    case 'document':
      return (Array.isArray(raw) ? raw : [raw]).map(String).filter(Boolean);

    // A canvas column holds canvas ids, for the same reason a document column holds document ids:
    // the HTML, its versions and its comments live in `canvases`, and save_canvas returns the id.
    case 'canvas':
      return (Array.isArray(raw) ? raw : [raw]).map(String).filter(Boolean);

    case 'agent': {
      /*
       * An edit may say WHO runs this row, and nothing else.
       *
       * The rest of the cell (state, run_id, output, timestamps) is the run's own record of itself,
       * written by runCell/finishCell through record_patch, which does not pass through here. A
       * blanket refusal looked safe but silently broke assignment: the Add-rows dialog set
       * {agent_id} on create, coercePatch threw, and every hand-added row lost its agent before it
       * ever reached the database.
       */
      if (typeof raw === 'object' && raw !== null) {
        const agentId = (raw as { agent_id?: unknown }).agent_id;
        if (typeof agentId === 'string' && /^[0-9a-f-]{36}$/i.test(agentId)) {
          return { agent_id: agentId, state: 'idle' };
        }
      }
      throw new PropertyValueError(p.key, 'an agent cell edit may only set {agent_id}; run state belongs to the run');
    }

    default:
      throw new PropertyValueError(p.key, `${p.type} is read-only`);
  }
}

/**
 * Validate a whole patch against a database's schema. Unknown keys are rejected rather than stored:
 * a typo that silently invents a property is how a schema stops describing its own data.
 */
export function coercePatch(
  props: PropertyDef[],
  patch: Record<string, unknown>,
): { values: Record<string, unknown>; clear: string[] } {
  const byKey = new Map(props.map((p) => [p.key, p]));
  const values: Record<string, unknown> = {};
  const clear: string[] = [];

  for (const [key, raw] of Object.entries(patch)) {
    const p = byKey.get(key);
    if (!p) throw new PropertyValueError(key, 'no such property on this database');
    /*
     * A provider owns its column's values.
     *
     * Not a matter of taste: the next refresh overwrites whatever was typed here, so an editable
     * enrichment cell is a text box that silently discards what you put in it. Refusing the edit
     * says so at the moment it happens. The runner writes through records_enrich_bulk, which does
     * not pass through here, so this closes the door without locking the provider out.
     */
    if (p.config?.source) throw new PropertyValueError(key, 'filled from a data source; refresh the column instead of editing it');
    // Agent is read-only EXCEPT for assignment: coerceValue admits {agent_id} and nothing else, so
    // "who runs this row" is editable while the run's own state never is.
    if (p.type !== 'agent' && READ_ONLY_TYPES.includes(p.type)) throw new PropertyValueError(key, 'read-only');
    const v = coerceValue(p, raw);
    if (v === undefined) clear.push(key);
    else values[key] = v;
  }
  return { values, clear };
}

/**
 * How far along a row is, from its status GROUP rather than from a list of status ids.
 *
 * Every status column the product creates is grouped the same way: optional triage first, then the
 * work to do, then what has started, then what is finished (Content: Suggested, To-do, In progress,
 * Complete; a new grid: To-do, In progress, Complete). Reading the group means a renamed or
 * added status keeps working, where a hardcoded ['done','published'] would quietly stop.
 *
 * The last group is finished and the one before it has started. Everything earlier is still waiting,
 * which is the only stage where an agent should be offered a one-click Run: past that, a row either
 * has work in flight or has work somebody has accepted, and re-running would overwrite it. Redoing
 * one is still possible by selecting the row deliberately, which is a different gesture with its own
 * confirmation.
 */
export type RowStage = 'waiting' | 'active' | 'complete';

export function rowStage(statusProp: PropertyDef | undefined, value: unknown): RowStage {
  const groups = statusProp?.config?.groups ?? [];
  // Fewer than three groups is not the convention above, so nothing can be inferred: treat every
  // row as still waiting rather than hiding a control on a guess.
  if (groups.length < 3 || value === undefined || value === null || value === '') return 'waiting';

  const id = String(value);
  const gi = groups.findIndex((g) => g.options.some((o) => o.id === id));
  if (gi < 0) return 'waiting';
  if (gi === groups.length - 1) return 'complete';
  if (gi === groups.length - 2) return 'active';
  return 'waiting';
}

/**
 * Where a row should sit while an agent is WORKING on it, and once it has finished.
 *
 * Read from the same group convention rowStage relies on: the last group is finished work and the
 * one before it is work under way. So the "in progress" group supplies both — its first option is
 * where a run puts the row when it starts, its last is where the run leaves it.
 *
 * In the seeded Content grid that is Drafting while the agent writes and Review when it is
 * done. Review rather than Done deliberately: the agent produced a DRAFT and nobody has read it.
 * Done is a person saying the work is good, which is not a claim a run gets to make on their
 * behalf, and the Complete group is exactly where a row stops being offered to agents.
 *
 * Returns nothing when the column does not follow the convention (fewer than three groups, or an
 * empty group), because a guessed status is worse than an unchanged one.
 */
export function workStatusIds(statusProp: PropertyDef | undefined): { started?: string; finished?: string } {
  const groups = statusProp?.config?.groups ?? [];
  if (groups.length < 3) return {};
  const active = groups[groups.length - 2]?.options ?? [];
  if (!active.length) return {};
  return { started: active[0].id, finished: active[active.length - 1].id };
}
