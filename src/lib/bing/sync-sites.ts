/**
 * The per-site loop of the daily Bing sync, kept apart from Inngest so it can be tested. Each site
 * succeeds or fails on its own, so one dead token cannot stop the sites after it, and a failure is
 * recorded where the Organic view reads it (bing_sync_status.error), so a dead connection says
 * "reconnect" instead of showing stale data as current.
 */
import { log } from '@/lib/log';

export interface BingSite {
  workspace_id: string;
  site_url: string;
}

export interface BingSitesResult {
  synced: number;
  skipped: number;
  failed: { workspace_id: string; site_url: string; error: string }[];
}

/** One line for the customer and for us. Long provider bodies are trimmed, not dropped. */
export function describeBingError(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : JSON.stringify(err);
  return (raw || 'Unknown error').slice(0, 500);
}

export async function syncEachBingSite(
  sites: BingSite[],
  runSite: (site: BingSite) => Promise<{ skipped?: string } | unknown>,
  recordFailure: (site: BingSite, message: string) => Promise<unknown>,
): Promise<BingSitesResult> {
  const out: BingSitesResult = { synced: 0, skipped: 0, failed: [] };
  for (const site of sites) {
    try {
      const r = await runSite(site);
      if (r && typeof r === 'object' && 'skipped' in r) out.skipped++;
      else out.synced++;
    } catch (err) {
      const message = describeBingError(err);
      out.failed.push({ ...site, error: message });
      // Recording is best effort: failing to write the error must not hide the next site's sync.
      try {
        await recordFailure(site, message);
      } catch (recordErr) {
        log.error('Bing sync failure could not be recorded', recordErr, { workspace_id: site.workspace_id, site_url: site.site_url });
      }
    }
  }
  return out;
}
