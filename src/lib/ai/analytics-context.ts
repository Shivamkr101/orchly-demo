/**
 * Who and what an AI event is about, as PostHog properties shared by agent traces, background
 * generations and MCP tool calls, so one breakdown (cost by workspace, feature area, initiator) works
 * across all of them. Plain properties rather than groups: OTel ingestion cannot set `$groups`, and a
 * property breaks down in every insight with no add-on.
 */
import { TtlCache } from '@/lib/cache/ttl-cache';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { USAGE_FEATURES } from '@/lib/services/usage-features';

export interface WorkspaceLabel {
  workspaceName: string | null;
  organizationId: string | null;
  organizationName: string | null;
}

const UNKNOWN: WorkspaceLabel = { workspaceName: null, organizationId: null, organizationName: null };
const labels = new TtlCache<WorkspaceLabel>(1000);
// A rename shows up within the hour; the lookup is one Supabase round trip per workspace per instance.
const LABEL_TTL = 60 * 60_000;

/** A workspace's name and organization. Cached per instance; never throws (unknown on failure). */
export async function workspaceLabel(workspaceId: string | null | undefined): Promise<WorkspaceLabel> {
  if (!workspaceId) return UNKNOWN;
  const hit = labels.get(workspaceId);
  if (hit) return hit;
  try {
    const { data, error } = await getSupabaseAdmin()
      .from('workspaces')
      .select('name, organization_id, organizations(name)')
      .eq('id', workspaceId)
      .maybeSingle();
    if (error) return UNKNOWN;
    const label: WorkspaceLabel = {
      workspaceName: data?.name ?? null,
      organizationId: data?.organization_id ?? null,
      organizationName: data?.organizations?.name ?? null,
    };
    labels.set(workspaceId, label, LABEL_TTL);
    return label;
  } catch {
    return UNKNOWN;
  }
}

/**
 * Who an event belongs to when no person is behind it: the workspace, so background work still
 * groups by customer. Its person profile is named after the workspace (usage-analytics.ts).
 */
export function workspaceDistinctId(workspaceId: string): string {
  return `workspace:${workspaceId}`;
}

/** 'person' when someone is behind the call (chat, a button, an API key's owner), else 'background'. */
type TriggeredBy = 'person' | 'background';

/** The properties every AI event carries, snake_cased like PostHog's own. */
export function aiEventProperties(p: {
  workspaceId: string;
  label: WorkspaceLabel;
  feature?: string | null;
  userId?: string | null;
}): Record<string, string> {
  const def = p.feature ? (USAGE_FEATURES as Record<string, { label: string; area: string; funding: string }>)[p.feature] : undefined;
  const props: Record<string, string | null | undefined> = {
    workspace_id: p.workspaceId,
    workspace_name: p.label.workspaceName,
    organization_id: p.label.organizationId,
    organization_name: p.label.organizationName,
    feature: p.feature,
    feature_label: def?.label ?? p.feature,
    feature_area: def?.area,
    funding: def?.funding,
    triggered_by: (p.userId ? 'person' : 'background') satisfies TriggeredBy,
  };
  return Object.fromEntries(Object.entries(props).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1]));
}
