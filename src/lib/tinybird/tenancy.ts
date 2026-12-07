/**
 * Tinybird endpoints are multi-tenant: one read token sees every workspace, and only the
 * `workspace_id` param narrows a read. Each endpoint declares it `required=True` (__tests__/tenancy),
 * and this fails loudly on the app side. Callers take the id from the resolved session (route()'s
 * verified workspace, the plugin or share-token lookup), never from an unchecked request value.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO = '00000000-0000-0000-0000-000000000000';

export function assertWorkspaceScoped(pipe: string, params: Record<string, unknown>): void {
  const id = params.workspace_id;
  if (typeof id !== 'string' || !UUID.test(id) || id === ZERO) {
    throw new Error(`Tinybird pipe ${pipe} called without a valid workspace_id`);
  }
}
