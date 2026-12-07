/**
 * Shopping catalog, in the background (docs/features/shopping-visibility.md). Import fetches a
 * Shopify catalog (CSV and Merchant files are parsed in the upload route, where the file already is).
 * Sync re-matches every product the AI has named, mirrors identity to Tinybird and closes open
 * imports; it is debounced per workspace, so back-to-back imports sync once.
 */
import { inngest } from '@/inngest/client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { fetchShopifyCatalog } from '@/lib/shopping/catalog/parse';
import { writeCatalog } from '@/lib/shopping/catalog/import';
import { syncProductIdentity } from '@/lib/shopping/catalog/sync';
import { toJson } from '@/lib/supabase/json';

type ImportEvent = { importId: string; workspaceId: string; domain: string };
type SyncEvent = { workspaceId: string };

export const shoppingCatalogImport = inngest.createFunction(
  {
    id: 'shopping-catalog-import',
    name: 'Shopping catalog import (Shopify)',
    concurrency: [{ limit: 5 }, { key: 'event.data.workspaceId', limit: 1 }],
    retries: 2,
  },
  { event: 'shopping/catalog.import' },
  async ({ event, step }) => {
    const { importId, workspaceId, domain } = event.data as ImportEvent;
    const db = getSupabaseAdmin();
    const stats = await step.run('fetch-and-write', async () => {
      try {
        const parsed = await fetchShopifyCatalog(domain);
        if (!parsed.items.length) throw new Error(`The store at ${domain} lists no products.`);
        const s = await writeCatalog(db, workspaceId, 'shopify', parsed);
        await db.from('shopping_catalog_imports').update({ status: 'matching', stats: toJson(s) }).eq('id', importId);
        return s;
      } catch (e) {
        await db.from('shopping_catalog_imports')
          .update({ status: 'failed', error: (e as Error).message, finished_at: new Date().toISOString() })
          .eq('id', importId);
        throw e;
      }
    });
    await step.sendEvent('sync', { name: 'shopping/catalog.sync', data: { workspaceId } satisfies SyncEvent });
    return stats;
  },
);

export const shoppingCatalogSync = inngest.createFunction(
  {
    id: 'shopping-catalog-sync',
    name: 'Shopping product identity sync',
    concurrency: [{ limit: 5 }, { key: 'event.data.workspaceId', limit: 1 }],
    debounce: { key: 'event.data.workspaceId', period: '10s' },
    retries: 2,
  },
  { event: 'shopping/catalog.sync' },
  async ({ event, step }) => {
    const { workspaceId } = event.data as SyncEvent;
    const db = getSupabaseAdmin();
    return step.run('sync', async () => {
      try {
        const s = await syncProductIdentity(db, workspaceId);
        // Debounced: this run may stand for several imports, so close every one still matching.
        const { data: open } = await db.from('shopping_catalog_imports')
          .select('id, stats').eq('workspace_id', workspaceId).eq('status', 'matching');
        for (const imp of (open ?? []) as Array<{ id: string; stats: object | null }>) {
          await db.from('shopping_catalog_imports').update({
            status: 'done', finished_at: new Date().toISOString(),
            stats: { ...(imp.stats ?? {}), matched: s.matched_catalog, seen: s.seen },
          }).eq('id', imp.id);
        }
        return s;
      } catch (e) {
        await db.from('shopping_catalog_imports')
          .update({ status: 'failed', error: (e as Error).message, finished_at: new Date().toISOString() })
          .eq('workspace_id', workspaceId).eq('status', 'matching');
        throw e;
      }
    });
  },
);
