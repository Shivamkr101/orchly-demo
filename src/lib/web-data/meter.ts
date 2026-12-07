import type { MeteredVendor } from '@/lib/services/provider-rates';
import type { WebAccounting } from './types';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';

/**
 * Write the usage_events row for one call.
 *
 * Awaited rather than fire-and-forget: on a serverless runtime a floating promise is routinely
 * killed the moment the handler returns, and a meter that silently drops writes under load is the
 * blindness this exists to prevent. It can never fail the call it measures.
 */
export async function meterCall(
  vendor: MeteredVendor,
  accounting: WebAccounting,
  call: { unitKind: string; units: number; status: string; errorMessage: string | null; durationMs: number },
): Promise<void> {
  if (accounting.via !== 'usage') return;
  try {
    const { getSupabaseAdmin } = await import('@/lib/supabase/lazy-admin');
    const { logProviderCall, getOrgIdFromWorkspace } = await import('@/lib/services/ai-usage-logger');
    const db = getSupabaseAdmin();
    const orgId = await getOrgIdFromWorkspace(db, accounting.workspaceId);
    if (!orgId) return;
    await logProviderCall(db, {
      organization_id: orgId,
      workspace_id: accounting.workspaceId,
      feature: accounting.feature,
      vendor,
      unitKind: call.unitKind,
      units: call.units,
      run_id: accounting.runId ?? null,
      duration_ms: call.durationMs,
      status: call.status,
      error_message: call.errorMessage,
      request_metadata: accounting.meta ?? {},
    });
  } catch (e) {
    void log.error('meter failed', errorMessage(e) || e);
  }
}
