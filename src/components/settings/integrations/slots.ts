import { createSlot } from '@/lib/edition/slots';
import type { IntegrationProvider } from '@/lib/integrations/providers';

/** Mounted with the Integrations page (an app install that returns to it). */
export const integrationsPageSlot = createSlot<{ onConnected: () => void }>();

/** Sections under an integration's connect form; `connectionId` is the connection open in the drawer. */
export const integrationDetailSlot = createSlot<{
  provider: IntegrationProvider;
  workspaceId: string;
  connectionId: string | null;
}>();
