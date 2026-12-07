/**
 * Saved results as operations: SQL over them, reading a page, exporting, listing.
 *
 * A read that is too big for one reply saves its whole answer and replies with a result id
 * (lib/results). These operations are how anyone works on it afterwards: the in-app agent and MCP
 * through the get_results tool, REST through /v1/results.
 */
import { z } from 'zod';
import { defineOp } from './define';
import { OpError, type OpContext } from './types';
import { getOrgIdFromWorkspace } from '@/lib/services/ai-usage-logger';
import type { ResultOwner } from '@/lib/results/types';
import { READ_MAX_CHARS, READ_MAX_ROWS } from '@/lib/results/types';

const RESULT_ID = z.string().regex(/^r_[a-z2-7]{16}$/, 'a result id: r_ followed by 16 letters and digits');

async function ownerOf(ctx: OpContext): Promise<ResultOwner> {
  if (!ctx.principal) throw new OpError('validation_error', 'Saved results are not available here.');
  return { workspaceId: ctx.workspaceId, organizationId: await getOrgIdFromWorkspace(ctx.db, ctx.workspaceId), principal: ctx.principal };
}

/** The first rows of `rows` that fit in `chars` characters. */
function fit(rows: Array<Record<string, unknown>>, chars: number) {
  let used = 0;
  let n = 0;
  for (const r of rows) {
    used += JSON.stringify(r).length + 1;
    if (used > chars && n) break;
    n++;
  }
  return rows.slice(0, n);
}

export const queryResultOp = defineOp({
  name: 'query_result',
  title: 'Query saved results',
  risk: 'read',
  access: 'core',
  description:
    'Run one read-only SQL SELECT (DuckDB) over saved results; tables are result ids, and several can be joined. ' +
    'The output is saved as a new result, so a big output can be paged, queried again or exported. ' +
    'Ratio columns (ctr, position, visibility, share_of_voice) are refused inside SUM or AVG: use each column\'s formula.',
  input: z.object({
    sql: z.string().min(1).max(20_000).describe('One SELECT, e.g. SELECT query, SUM(clicks) AS clicks FROM r_abcdefghijklmnop GROUP BY query ORDER BY clicks DESC LIMIT 50'),
    preview_rows: z.number().int().min(0).max(200).optional().describe('Rows to show inline (default 50).'),
  }),
  execute: async (input, ctx) => {
    const owner = await ownerOf(ctx);
    const { runResultSql } = await import('@/lib/results/sql');
    const { savedRef } = await import('@/lib/results/answer');
    const { meta, preview } = await runResultSql(owner, input.sql, input.preview_rows ?? 50);
    const rows = fit(preview, 20_000);
    return { ...savedRef(meta), rows, rows_shown: rows.length };
  },
});

export const readResultOp = defineOp({
  name: 'read_result',
  title: 'Read a saved result',
  risk: 'read',
  access: 'core',
  description: 'A page of one saved result: pick columns, sort by one, and page with offset. Rows come in the stored order unless sorted.',
  input: z.object({
    id: RESULT_ID,
    offset: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(READ_MAX_ROWS).optional().describe(`Rows (default 100, at most ${READ_MAX_ROWS}).`),
    columns: z.array(z.string()).max(50).optional(),
    order_by: z.string().optional(),
    desc: z.boolean().optional(),
  }),
  execute: async (input, ctx) => {
    const owner = await ownerOf(ctx);
    const { readResultPage } = await import('@/lib/results/sql');
    const { describeColumns } = await import('@/lib/results/answer');
    const offset = input.offset ?? 0;
    const { meta, rows: page, columns } = await readResultPage(owner, input.id, { offset, limit: input.limit ?? 100, columns: input.columns, orderBy: input.order_by, desc: input.desc });
    const rows = fit(page, READ_MAX_CHARS);
    const next = offset + rows.length;
    return {
      result_id: meta.id,
      row_count: meta.rowCount,
      columns: describeColumns(columns),
      ...(meta.summary ? { summary: meta.summary } : {}),
      rows,
      offset,
      next_offset: next < meta.rowCount ? next : null,
    };
  },
});

export const exportResultOp = defineOp({
  name: 'export_result',
  title: 'Export a saved result',
  risk: 'read',
  access: 'core',
  description: 'A download link (valid 6 hours, no sign-in needed) for a whole saved result as CSV, JSON Lines or Parquet.',
  input: z.object({
    id: RESULT_ID,
    format: z.enum(['csv', 'jsonl', 'parquet']).optional().describe('Default csv.'),
    name: z.string().max(80).optional().describe('File name, without the extension.'),
  }),
  execute: async (input, ctx) => {
    const owner = await ownerOf(ctx);
    const { exportResult } = await import('@/lib/results/sql');
    const out = await exportResult(owner, input.id, input.format ?? 'csv', input.name);
    return { result_id: out.meta.id, url: out.url, expires_at: out.expiresAt, file_name: out.fileName, bytes: out.bytes, rows: out.meta.rowCount };
  },
});

export const listResultsOp = defineOp({
  name: 'list_results',
  title: 'List saved results',
  risk: 'read',
  access: 'core',
  description: 'The saved results this conversation or key can use, newest first: id, what made it, rows, columns, expiry.',
  input: z.object({ limit: z.number().int().min(1).max(100).optional() }),
  execute: async (input, ctx) => {
    const owner = await ownerOf(ctx);
    const { listResults } = await import('@/lib/results/store');
    const { describeColumns } = await import('@/lib/results/answer');
    const list = await listResults(owner, input.limit ?? 20);
    return {
      results: list.map((m) => ({
        result_id: m.id, source: m.source, args: m.sourceArgs, row_count: m.rowCount,
        columns: describeColumns(m.columns), created_at: m.createdAt, expires_at: m.expiresAt,
      })),
    };
  },
});

export const RESULT_OPS = [queryResultOp, readResultOp, exportResultOp, listResultsOp];
