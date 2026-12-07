// API: the workspace's product catalog. GET = category rail + counts + latest import.
// DELETE = remove the catalog (products deactivated, identity re-synced so history un-attributes).

import { NextResponse } from 'next/server';
import { route } from '@/lib/route';
import { requireShopping } from '@/lib/shopping/api-context';
import { catalogOverview } from '@/lib/shopping/catalog/read';
import { inngest } from '@/inngest/client';
import { syncProductIdentity } from '@/lib/shopping/catalog/sync';
import { bumpDataVersion } from '@/lib/cache/redis-cache';

export const GET = route({ cache: true }, async ({ ws, db, workspaceId, time }) => {
  await requireShopping(ws);
  const body = await time('view', catalogOverview(db, workspaceId));
  // A running import is polled every few seconds: never let the browser reuse its status.
  const running = body.lastImport?.status === 'running' || body.lastImport?.status === 'matching';
  return running ? NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } }) : body;
});

export const DELETE = route({}, async ({ ws, db, workspaceId }) => {
  await requireShopping(ws);
  const { error } = await db.from('shopping_catalog_products')
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('workspace_id', workspaceId).eq('is_active', true);
  if (error) throw error;
  await db.from('shopping_catalog_categories').delete().eq('workspace_id', workspaceId);
  await bumpDataVersion(workspaceId, 'shopping');
  try {
    await inngest.send({ name: 'shopping/catalog.sync', data: { workspaceId } });
  } catch {
    await syncProductIdentity(db, workspaceId); // queue down: un-attribute now rather than never
  }
  return { ok: true };
});
