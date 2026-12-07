import { route } from '@/lib/route';
import { readSetupStatus } from '@/lib/setup/registry';

/** GET /api/setup-status?workspace_id=  Which features this workspace has set up (src/lib/setup/registry.ts). */
export const GET = route({}, async ({ db, workspaceId }) => ({ status: await readSetupStatus(db, workspaceId) }));
