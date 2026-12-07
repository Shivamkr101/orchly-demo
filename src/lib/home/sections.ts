/**
 * Parts of the Home summary added by paid features (ee/home.ts): each is loaded with the bundle and
 * returned under `sections[key]`. The community summary is the analytics strip alone.
 */
import { createRegistry } from '@/lib/edition/registry';
import type { Db } from '@/lib/supabase/db';

export interface HomeSummarySection {
  key: string;
  load: (args: { admin: Db; workspaceId: string }) => Promise<unknown>;
}

export const homeSummarySections = createRegistry<HomeSummarySection>();
