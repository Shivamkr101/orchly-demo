/**
 * Organic segment definitions (branded terms, topic clusters, content groups) plus the pure helpers
 * that turn them into pipe parameters. They change only in Organic settings, so they sit in Redis
 * under one key per workspace (one GET instead of a Postgres hop) that the settings route deletes on
 * write. Downstream tables are keyed by the definitions themselves, so no data version has to move.
 */
import { invalidate, withCache } from '@/lib/cache/redis-cache';
import type { Db } from '@/lib/supabase/db';

type RuleOp = 'contains' | 'equals' | 'not_contains';
export interface GroupRule { op: RuleOp; value: string }
export interface SegmentCluster { id: string; name: string; keywords: string[] }
export interface SegmentGroup { id: string; name: string; match: 'all' | 'any'; rules: GroupRule[] }
export interface SegmentDefs { branded: string[]; clusters: SegmentCluster[]; groups: SegmentGroup[] }

export type SegmentPipeParams = Record<string, string | string[]>;

const TTL_SECONDS = 60 * 60;
const key = (workspaceId: string) => `gscseg:v1:${workspaceId}`;

const cleanRules = (rules: unknown): GroupRule[] =>
  (Array.isArray(rules) ? rules : [])
    .filter((r): r is GroupRule => !!r && typeof r === 'object' && ['contains', 'equals', 'not_contains'].includes((r as GroupRule).op) && typeof (r as GroupRule).value === 'string')
    .map((r) => ({ op: r.op, value: r.value }))
    .filter((r) => r.value.length > 0);

/** All three definition lists for a workspace, oldest first, from Redis (Postgres on a miss). */
export function loadSegmentDefs(admin: Db, workspaceId: string): Promise<SegmentDefs> {
  return withCache<SegmentDefs>(key(workspaceId), TTL_SECONDS, async () => {
    const [branded, clusters, groups] = await Promise.all([
      admin.from('gsc_branded_keywords').select('term').eq('workspace_id', workspaceId).order('created_at'),
      admin.from('gsc_topic_clusters').select('id, name, keywords').eq('workspace_id', workspaceId).order('created_at'),
      admin.from('gsc_content_groups').select('id, name, match, rules').eq('workspace_id', workspaceId).order('created_at'),
    ]);
    // A failed read must not be cached as "no segments".
    const failed = branded.error ?? clusters.error ?? groups.error;
    if (failed) throw new Error(`segment definitions: ${failed.message}`);
    return {
      branded: ((branded.data ?? []) as { term: string | null }[]).map((r) => r.term ?? '').filter(Boolean),
      clusters: ((clusters.data ?? []) as { id: string; name: string; keywords: string[] | null }[]).map((c) => ({
        id: c.id, name: c.name, keywords: (c.keywords ?? []).filter(Boolean),
      })),
      groups: ((groups.data ?? []) as { id: string; name: string; match: string; rules: unknown }[]).map((g) => ({
        id: g.id, name: g.name, match: g.match === 'any' ? 'any' : 'all', rules: cleanRules(g.rules),
      })),
    };
  });
}

/** Called by the settings route after any change to branded terms, clusters or groups. */
export function invalidateSegmentDefs(workspaceId: string): Promise<void> {
  return invalidate(key(workspaceId));
}

/** True when the query string selects a segment, i.e. when the definitions are needed at all. */
export function wantsSegments(sp: URLSearchParams): boolean {
  const branded = sp.get('branded');
  return branded === 'branded' || branded === 'non_branded' || !!sp.get('cluster_id') || !!sp.get('group_id');
}

/** One content group's rules as the grp_* predicate the facts pipes take. */
export function groupRulesToParams(match: string, rules: GroupRule[]): SegmentPipeParams {
  const pick = (op: RuleOp) => rules.filter((r) => r.op === op).map((r) => r.value);
  const p: SegmentPipeParams = { grp_match: match === 'any' ? 'any' : 'all' };
  const contains = pick('contains');
  const equals = pick('equals');
  const notContains = pick('not_contains');
  if (contains.length) p.grp_contains = contains;
  if (equals.length) p.grp_equals = equals;
  if (notContains.length) p.grp_not_contains = notContains;
  return p;
}

/**
 * The segment selection in the query string (?branded=, ?cluster_id=, ?group_id=) as pipe params.
 * `active` means a query or page predicate is in play, so the caller must read the facts pipes.
 * Unknown ids resolve to nothing, as before.
 */
export function segmentParams(defs: SegmentDefs | null, sp: URLSearchParams): { params: SegmentPipeParams; active: boolean } {
  const params: SegmentPipeParams = {};
  if (!defs) return { params, active: false };
  const branded = sp.get('branded');
  const clusterId = sp.get('cluster_id');
  const groupId = sp.get('group_id');

  if ((branded === 'branded' || branded === 'non_branded') && defs.branded.length) {
    if (branded === 'non_branded') params.query_not_contains_any = defs.branded;
    else params.query_contains_any = defs.branded;
  }
  // The cluster is more specific, so it overrides a branded include.
  if (clusterId) {
    const kws = defs.clusters.find((c) => c.id === clusterId)?.keywords ?? [];
    if (kws.length) params.query_contains_any = kws;
  }
  if (groupId) {
    const g = defs.groups.find((x) => x.id === groupId);
    if (g && g.rules.length) Object.assign(params, groupRulesToParams(g.match, g.rules));
  }
  return { params, active: Object.keys(params).length > 0 };
}

const OP_CODE: Record<RuleOp, 'c' | 'e' | 'n'> = { contains: 'c', equals: 'e', not_contains: 'n' };

/**
 * Many groups as the two JSON params of gsc_group_kpis / ga_group_kpis: one match mode per group, and
 * every rule as [1-based group index, op code, value]. JSON because a rule value may hold a comma, which
 * would split a Tinybird Array param.
 */
export function groupDefsParam(groups: { match: 'all' | 'any'; rules: GroupRule[] }[]): { group_matches: string; group_rules: string } {
  return {
    group_matches: JSON.stringify(groups.map((g) => g.match)),
    group_rules: JSON.stringify(groups.flatMap((g, i) => g.rules.map((r) => [i + 1, OP_CODE[r.op], r.value]))),
  };
}

/** Topic clusters as groups: any keyword contained in the query. */
export function clustersAsGroups(clusters: SegmentCluster[]): { id: string; name: string; match: 'any'; rules: GroupRule[] }[] {
  return clusters
    .filter((c) => c.keywords.length)
    .map((c) => ({ id: c.id, name: c.name, match: 'any' as const, rules: c.keywords.map((k) => ({ op: 'contains' as const, value: k })) }));
}

/** Content groups that can match anything (at least one rule). */
export const usableGroups = (groups: SegmentGroup[]) => groups.filter((g) => g.rules.length > 0);
