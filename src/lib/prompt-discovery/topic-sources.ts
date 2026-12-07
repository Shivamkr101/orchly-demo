import { createRegistry } from '@/lib/edition/registry';
import type { EvidenceSource, Market } from './types';
import type { Db } from '@/lib/supabase/db';

/**
 * A source of real questions looked up per topic phrase, beside the Reddit search every edition has.
 * Paid features add Google's "People also ask" (ee/server.ts).
 */
export interface TopicEvidenceSource {
  source: EvidenceSource;
  /** Questions found for the phrase. Throws when the source cannot be reached. */
  questions(db: Db, workspaceId: string, phrase: string, market: Market): Promise<string[]>;
  /** Shown when every lookup failed, and when none found anything. */
  notes: { unavailable: string; empty: string };
}

export const topicEvidenceSources = createRegistry<TopicEvidenceSource>();
