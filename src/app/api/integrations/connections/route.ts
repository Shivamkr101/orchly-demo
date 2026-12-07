import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { requireIntegrationEditor } from '@/lib/ai-traffic/integration-auth';
import { toJson } from '@/lib/supabase/db';
import { sealConfig, sealSecretRow } from '@/lib/crypto/connection-secrets';

export const dynamic = 'force-dynamic';

/**
 * POST /api/integrations/connections
 *   { workspaceId, connectionId?, provider, name, integrationType, providerCategory, description,
 *     config, secret?: { value, keyName } }
 *
 * Saves an API-key style connection from Settings, Integrations. It runs on the server because the
 * credential is encrypted before it is stored, and the key lives only in the app, not the database.
 *
 * Edit access required, an empty secret on an edit keeps the stored one, and the connection is
 * updated in place or inserted. A replaced secret row is deleted rather than left orphaned.
 */

const text = (max: number) => z.string().nullish().catch(null).transform((v) => v?.slice(0, max) ?? null);

export const POST = route({
  body: z.object({
    provider: z.string({ required_error: 'provider and name are required.' }).max(64).regex(/^[a-z0-9_]+$/, 'provider and name are required.'),
    name: z.string({ required_error: 'provider and name are required.' }).min(1, 'provider and name are required.').transform((v) => v.slice(0, 200)),
    connectionId: z.string().uuid('connectionId is not valid.').nullish(),
    integrationType: text(32),
    providerCategory: text(64),
    description: text(1000),
    config: z.record(z.unknown()).catch({}).default({}),
    secret: z.object({ value: z.string().catch(''), keyName: text(64) }).nullish().catch(null),
  }),
}, async ({ body, db, workspaceId, userId }) => {
  await requireIntegrationEditor(db, workspaceId, userId);
  const secretValue = body.secret?.value ?? '';

  let existing: { id: string; secret_id: string | null } | null = null;
  if (body.connectionId) {
    const { data } = await db.from('connections').select('id, secret_id').eq('id', body.connectionId).eq('workspace_id', workspaceId).maybeSingle();
    if (!data) throw new RouteError(404, 'Connection not found.');
    existing = data;
  }

  let secretId: string | null = null;
  if (secretValue) {
    const row = sealSecretRow(secretValue);
    const { error } = await db.from('secrets').insert({
      ...row, workspace_id: workspaceId, provider: body.provider, key_name: body.secret?.keyName || 'api_key', created_by: userId,
    });
    if (error) throw error;
    secretId = row.id;
  }

  const fields = {
    name: body.name,
    provider: body.provider,
    integration_type: body.integrationType ?? 'api_key',
    provider_category: body.providerCategory,
    description: body.description,
    // A credential typed into a config field is sealed too; settings pass through untouched.
    config: toJson(sealConfig(body.config)),
    is_active: true,
  };

  if (existing) {
    const { data, error } = await db.from('connections')
      .update({ ...fields, secret_id: secretId ?? existing.secret_id, updated_at: new Date().toISOString() })
      .eq('id', existing.id).eq('workspace_id', workspaceId)
      .select('id').single();
    if (error) throw error;
    if (secretId && existing.secret_id && existing.secret_id !== secretId) {
      await db.from('secrets').delete().eq('id', existing.secret_id).eq('workspace_id', workspaceId);
    }
    return { id: data.id };
  }
  const { data, error } = await db.from('connections')
    .insert({ ...fields, workspace_id: workspaceId, secret_id: secretId })
    .select('id').single();
  if (error) {
    if (secretId) await db.from('secrets').delete().eq('id', secretId);
    throw error;
  }
  return { id: data.id };
});
