// API: import a product catalog.
//   POST JSON { workspace_id, source: 'shopify', domain }  -> fetched in the background (Inngest)
//   POST multipart { workspace_id, file, source?: 'csv' | 'google_merchant' } -> parsed and written here
//   GET ?workspace_id&id -> one import's status, for the progress view
// Either way the identity sync runs next and closes the import (src/inngest/shopping-catalog.ts).

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { authorizeShopping, requireShopping } from '@/lib/shopping/api-context';
import { parseMerchantFeed, parseOrchlyCsv, storeOrigin } from '@/lib/shopping/catalog/parse';
import { writeCatalog } from '@/lib/shopping/catalog/import';
import { syncProductIdentity } from '@/lib/shopping/catalog/sync';
import { inngest } from '@/inngest/client';
import { safeFetch } from '@/lib/security/safe-fetch';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';
import { toJson } from '@/lib/supabase/json';

export const maxDuration = 300;
const MAX_BYTES = 25 * 1024 * 1024;

export const GET = route({ query: z.object({ id: z.string().min(1) }) }, async ({ query, ws, db, workspaceId }) => {
  await requireShopping(ws);
  const { data } = await db.from('shopping_catalog_imports')
    .select('id, source, input, status, stats, error, created_at, finished_at')
    .eq('workspace_id', workspaceId).eq('id', query.id).maybeSingle();
  if (!data) throw new RouteError(404, 'Not found');
  return data;
});

// Not route(): a file upload names its workspace in a multipart form field, which route() cannot read.
export async function POST(request: NextRequest) {
  const isForm = (request.headers.get('content-type') ?? '').includes('multipart/form-data');
  const form = isForm ? await request.formData() : null;
  const body = isForm ? null : await request.json().catch(() => null);
  const workspaceId = String(form?.get('workspace_id') ?? body?.workspace_id ?? '');
  if (!workspaceId) return NextResponse.json({ error: 'workspace_id is required' }, { status: 400 });
  const auth = await authorizeShopping(workspaceId);
  if ('error' in auth) return auth.error;
  const db = auth.db;

  // Shopify: validate the address now, fetch in the background.
  if (!isForm) {
    if (body?.source !== 'shopify' || !body?.domain) return NextResponse.json({ error: 'Enter your store address.' }, { status: 400 });
    let origin: string;
    try { origin = storeOrigin(String(body.domain)); } catch (e) {
      const msg = errorMessage(e);
      return NextResponse.json({ error: msg.startsWith('Enter') ? msg : 'That does not look like a web address.' }, { status: 400 });
    }
    const probe = await safeFetch(`${origin}/products.json?limit=1`, { headers: { Accept: 'application/json' } }, { timeoutMs: 15_000 }).catch(() => null);
    if (!probe?.ok || !(probe.headers.get('content-type') ?? '').includes('json')) {
      return NextResponse.json({ error: `We could not find a Shopify catalog at ${origin.replace('https://', '')}. Check the address, or upload a CSV.` }, { status: 422 });
    }
    const { data: imp, error } = await db.from('shopping_catalog_imports')
      .insert({ workspace_id: workspaceId, source: 'shopify', input: origin.replace('https://', ''), created_by: auth.userId })
      .select('id').single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    try {
      await inngest.send({ name: 'shopping/catalog.import', data: { importId: imp.id, workspaceId, domain: origin } });
    } catch (e) {
      await db.from('shopping_catalog_imports')
        .update({ status: 'failed', error: 'The import could not be queued. Try again in a minute.', finished_at: new Date().toISOString() }).eq('id', imp.id);
      await log.error('catalog import could not be queued', e, { workspace_id: workspaceId, route: 'shopping/catalog/import' });
      return NextResponse.json({ error: 'The import could not be queued. Try again in a minute.' }, { status: 503 });
    }
    return NextResponse.json({ importId: imp.id });
  }

  // A file is parsed and written here, then matched in the background.
  const file = form!.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a file to upload.' }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'The file is over 25 MB. Split it, or use a Merchant Center feed.' }, { status: 413 });
  const text = await file.text();
  const head = text.slice(0, 2000).toLowerCase();
  const merchant = form!.get('source') === 'google_merchant'
    || /item_group_id|image_link|google_product_category|\bg:/.test(head)
    || file.name.toLowerCase().endsWith('.tsv') || file.name.toLowerCase().endsWith('.json');
  const source = merchant ? 'google_merchant' : 'csv';

  let parsed;
  try {
    parsed = merchant ? parseMerchantFeed(text) : parseOrchlyCsv(text);
  } catch (e) {
    return NextResponse.json({ error: `We could not read that file: ${errorMessage(e)}` }, { status: 422 });
  }
  if (!parsed.items.length) return NextResponse.json({ error: parsed.warnings[0] ?? 'The file has no products.' }, { status: 422 });

  const { data: imp, error } = await db.from('shopping_catalog_imports')
    .insert({ workspace_id: workspaceId, source, input: file.name, created_by: auth.userId })
    .select('id').single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  try {
    const stats = await writeCatalog(db, workspaceId, source, parsed);
    await db.from('shopping_catalog_imports').update({ status: 'matching', stats: toJson(stats) }).eq('id', imp.id);
    try {
      await inngest.send({ name: 'shopping/catalog.sync', data: { workspaceId } });
    } catch (e) {
      // The catalog is written; matching must not be lost to a queue outage, so do it here (seconds).
      log.warn('catalog sync could not be queued, matching inline', { workspace_id: workspaceId, error: errorMessage(e) });
      const s = await syncProductIdentity(db, workspaceId);
      await db.from('shopping_catalog_imports').update({
        status: 'done', finished_at: new Date().toISOString(), stats: toJson({ ...stats, matched: s.matched_catalog, seen: s.seen }),
      }).eq('id', imp.id);
    }
    return NextResponse.json({ importId: imp.id, stats });
  } catch (e) {
    await db.from('shopping_catalog_imports')
      .update({ status: 'failed', error: errorMessage(e), finished_at: new Date().toISOString() }).eq('id', imp.id);
    return NextResponse.json({ error: errorMessage(e) }, { status: 500 });
  }
}
