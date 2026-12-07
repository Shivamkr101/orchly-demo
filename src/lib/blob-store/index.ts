import { gzipSync, gunzipSync } from 'zlib';
import { createHash } from 'crypto';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';

/**
 * Object storage for large raw payloads (AI response bodies). Source of truth for lifetime retention.
 * Default backend: Supabase Storage (private bucket `ai-responses`, S3-backed) — chosen because it's
 * cheapest+simplest for our many-small-objects, write-heavy workload (no per-op fees) and adds no new
 * vendor. Swappable: the BlobStore interface lets us move to R2/S3 later without touching callers.
 *
 * Responses are gzip-compressed (~2.5x on markdown prose) and keyed flat per workspace:
 *   {workspace_id}/{execution_id}.json.gz   holding { response_text, markdown_response }.
 */

const BUCKET = process.env.AI_RESPONSES_BUCKET ?? 'ai-responses';

interface ResponsePayload {
  response_text: string;
  markdown_response?: string;
}

export interface BlobStore {
  putResponse(workspaceId: string, executionId: string, payload: ResponsePayload): Promise<void>;
  getResponse(workspaceId: string, executionId: string): Promise<ResponsePayload | null>;
  getResponses(workspaceId: string, executionIds: string[]): Promise<Map<string, ResponsePayload>>;
  // Citation article markdown — GLOBAL (not per-workspace): a cited URL is public content, stored once.
  putCitationMarkdown(blobKey: string, markdown: string): Promise<void>;
  getCitationMarkdown(blobKey: string): Promise<string | null>;
}

function responseKey(workspaceId: string, executionId: string): string {
  return `${workspaceId}/${executionId}.json.gz`;
}

/** Stable global blob key for a cited page's markdown, derived from its normalized URL. */
export function citationMarkdownKey(normalizedUrl: string): string {
  const hash = createHash('sha256').update(normalizedUrl).digest('hex');
  return `citation-pages/${hash}.md.gz`;
}

class SupabaseBlobStore implements BlobStore {
  async putResponse(workspaceId: string, executionId: string, payload: ResponsePayload): Promise<void> {
    const admin = getSupabaseAdmin();
    const body = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
    const { error } = await admin.storage
      .from(BUCKET)
      .upload(responseKey(workspaceId, executionId), body, {
        contentType: 'application/gzip',
        upsert: true,
      });
    if (error) throw new Error(`blob putResponse failed: ${error.message}`);
  }

  async getResponse(workspaceId: string, executionId: string): Promise<ResponsePayload | null> {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin.storage.from(BUCKET).download(responseKey(workspaceId, executionId));
    if (error || !data) return null;
    try {
      const buf = Buffer.from(await data.arrayBuffer());
      return JSON.parse(gunzipSync(buf).toString('utf8')) as ResponsePayload;
    } catch {
      return null;
    }
  }

  async getResponses(workspaceId: string, executionIds: string[]): Promise<Map<string, ResponsePayload>> {
    const out = new Map<string, ResponsePayload>();
    // small fan-out; drill-down lists are bounded (≤ ~40)
    await Promise.all(
      executionIds.map(async (id) => {
        const r = await this.getResponse(workspaceId, id);
        if (r) out.set(id, r);
      }),
    );
    return out;
  }

  async putCitationMarkdown(blobKey: string, markdown: string): Promise<void> {
    const admin = getSupabaseAdmin();
    const body = gzipSync(Buffer.from(markdown, 'utf8'));
    const { error } = await admin.storage
      .from(BUCKET)
      .upload(blobKey, body, { contentType: 'application/gzip', upsert: true });
    if (error) throw new Error(`blob putCitationMarkdown failed: ${error.message}`);
  }

  async getCitationMarkdown(blobKey: string): Promise<string | null> {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin.storage.from(BUCKET).download(blobKey);
    if (error || !data) return null;
    try {
      return gunzipSync(Buffer.from(await data.arrayBuffer())).toString('utf8');
    } catch {
      return null;
    }
  }
}

let instance: BlobStore | null = null;

/** The configured blob store (Supabase Storage today; swappable to R2/S3 later). */
export function getBlobStore(): BlobStore {
  if (!instance) instance = new SupabaseBlobStore();
  return instance;
}
