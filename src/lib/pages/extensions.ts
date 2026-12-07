/**
 * Where paid features plug into Page 360 on the server: what they add to the workspace context the
 * table and drawer read, and what they add to one page's detail. Registered through @edition/pages,
 * which lib/pages/server.ts loads, so every reader of Page 360 sees the same registrations.
 */
import { createRegistry } from '@/lib/edition/registry';
import type { Period } from '@/lib/gsc/dashboard';
import type { PipeName, PipeParams } from '@/lib/tinybird/query';
import type { PageDetail, PageDetailExtensions } from './detail';
import type { Source, SourceFlags } from './fields';
import type { Db } from '@/lib/supabase/db';

/** Fields a paid feature keeps on the workspace context, declared by augmenting this interface. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by declaration merging
export interface WorkspaceContextExtensions {}

export type WorkspaceContext = {
  /** The primary domain without "www.", or null when the workspace has none on file. */
  host: string | null;
  sources: SourceFlags;
  /** Extra parameters for the pages pipe, so a registered source's columns are filled in. */
  pipeParams: Record<string, string>;
} & Partial<WorkspaceContextExtensions>;

export interface ContextContribution {
  /** A domain to use when the workspace has none on its brand profile. */
  host?: string | null;
  sources?: Partial<Record<Source, boolean>>;
  pipeParams?: Record<string, string>;
  extensions?: Partial<WorkspaceContextExtensions>;
}

export interface PagesContextContributor {
  key: string;
  load: (admin: Db, workspaceId: string) => Promise<ContextContribution>;
}

export const pagesContextContributors = createRegistry<PagesContextContributor>();

/** What every enricher is given: the same inputs the core page detail is read with. */
export interface PageDetailInput {
  admin: Db;
  workspaceId: string;
  ctx: WorkspaceContext;
  path: string;
  period: Period;
  granularity: 'day' | 'week' | 'month';
  /** Tinybird, cached per pipe or not, as the caller asked. */
  read: (pipe: PipeName, params: PipeParams) => Promise<Record<string, unknown>[]>;
}

/** What inspect (kind page) says about an enricher's part of the payload. */
export interface PageDetailDescription {
  /** The feature knows this page, so it exists even without traffic. */
  found: boolean;
  fields: Record<string, unknown>;
}

export interface PageDetailEnricher {
  key: string;
  load: (input: PageDetailInput) => Promise<Partial<PageDetailExtensions>>;
  describe?: (detail: PageDetail) => PageDetailDescription;
}

export const pageDetailEnrichers = createRegistry<PageDetailEnricher>();

/** Every enricher at once, merged in registration order (a later one wins a shared field). */
export async function runPageDetailEnrichers(
  input: PageDetailInput,
  enrichers: readonly PageDetailEnricher[] = pageDetailEnrichers.list(),
): Promise<Partial<PageDetailExtensions>> {
  const parts = await Promise.all(enrichers.map((e) => e.load(input)));
  return Object.assign({}, ...parts) as Partial<PageDetailExtensions>;
}

/** The enrichers' descriptions for inspect (kind page), merged. */
export function describePageDetail(
  detail: PageDetail,
  enrichers: readonly PageDetailEnricher[] = pageDetailEnrichers.list(),
): PageDetailDescription {
  const parts = enrichers.flatMap((e) => (e.describe ? [e.describe(detail)] : []));
  return { found: parts.some((p) => p.found), fields: Object.assign({}, ...parts.map((p) => p.fields)) };
}

/** Every contributor at once; read alongside the core context, not after it. */
export function loadContextContributions(
  admin: Db,
  workspaceId: string,
  contributors: readonly PagesContextContributor[] = pagesContextContributors.list(),
): Promise<ContextContribution[]> {
  return Promise.all(contributors.map((c) => c.load(admin, workspaceId)));
}

/** The contributions folded over the core context: the brand's own domain wins over a fallback. */
export function foldContextContributions(base: WorkspaceContext, parts: readonly ContextContribution[]): WorkspaceContext {
  return parts.reduce<WorkspaceContext>((ctx, p) => ({
    ...ctx,
    ...p.extensions,
    host: ctx.host ?? p.host ?? null,
    sources: { ...ctx.sources, ...p.sources },
    pipeParams: { ...ctx.pipeParams, ...p.pipeParams },
  }), base);
}
