/**
 * The shape every list answers in (lib/toolset list_records, REST lists): the kind, the rows of this
 * page, and the cursor to the next. A request past what one reply holds is saved for get_results
 * (core/large-results.ts), so `limit` may be large without flooding a conversation.
 */
import { z } from 'zod';

export const LIMIT = {
  // Described once in the list_records tool description rather than on every kind.
  limit: z.number().int().min(1).max(1000).optional(),
  cursor: z.string().max(400).optional(),
};

export interface RecordPage<T = Record<string, unknown>> {
  kind: string;
  rows: T[];
  next_cursor: string | null;
  /** Rows matching in all, when the source can count them cheaply. */
  total?: number;
  [extra: string]: unknown;
}
