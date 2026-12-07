/**
 * Answer previews: the first RESPONSE_PREVIEW_CHARS of an answer, stored on the execution row at
 * ingest so list views never download response blobs. The full body stays in the blob store, fetched
 * when one answer is opened. Older rows have no preview, and readers fetch the blob for just those.
 */
import { getBlobStore } from '@/lib/blob-store';

export const RESPONSE_PREVIEW_CHARS = 1500;

/** The stored preview for an answer body, or null when there is no body. */
export function responsePreview(text: string | null | undefined): string | null {
  const t = (text ?? '').trim() ? text! : '';
  return t ? t.slice(0, RESPONSE_PREVIEW_CHARS) : null;
}

export interface PreviewResult {
  text: string;
  /** True when the full answer is longer than the preview (the drawer then fetches it). */
  truncated: boolean;
}

/**
 * Preview text per execution id. `stored` maps ids to the column value read with the row. Ids with
 * no stored preview are read from the blob store in one batch and trimmed the same way.
 *
 * A stored preview of exactly RESPONSE_PREVIEW_CHARS is reported truncated: the column cannot say
 * whether the answer was longer, and the drawer fetching the full body is the safe side.
 */
export async function previewsFor(
  workspaceId: string,
  ids: string[],
  stored: Map<string, string | null | undefined>,
): Promise<Map<string, PreviewResult>> {
  const out = new Map<string, PreviewResult>();
  const missing: string[] = [];
  for (const id of ids) {
    const p = stored.get(id);
    if (p) out.set(id, { text: p, truncated: p.length >= RESPONSE_PREVIEW_CHARS });
    else missing.push(id);
  }
  if (missing.length) {
    const blobs = await getBlobStore().getResponses(workspaceId, missing).catch(() => new Map());
    for (const id of missing) {
      const body = (blobs.get(id) as { response_text?: string } | undefined)?.response_text ?? '';
      out.set(id, { text: body.slice(0, RESPONSE_PREVIEW_CHARS), truncated: body.length > RESPONSE_PREVIEW_CHARS });
    }
  }
  return out;
}
