/**
 * The AI Traffic log: visits newest first, filtered and paginated in Tinybird (ai_traffic_audit_logs),
 * with the total from the pipe's count_only mode. A window reaching today is never cached, since a log
 * must be live; a closed window changes only on a backfill, which bumps 'traffic', so it is cached.
 */
import { queryPipe } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { parseDay, windowIsLive, todayUtc } from './window';
import { botTypeStyle } from './bot-types';
import { botCategory } from './patterns';

export interface LogRow {
  visited_at: string; page_path: string; page_url: string; visitor_type: string; bot_platform: string;
  bot_name: string; bot_type: string; country: string; status_code: number; ip_hash: string; referrer: string;
  user_agent: string; bot_verification: string
}

export interface LogQuery {
  startDate?: string | null
  endDate?: string | null
  platform?: string | null
  visitorType?: string | null
  statusCode?: string | null
  search?: string | null
}

/** Rows per request for a table page. */
const MAX_LOG_PAGE = 100;

/** Filter params shared by the page read, the count and the export. Unknown values are dropped. */
export function logFilterParams(workspaceId: string, q: LogQuery): Record<string, string | number> {
  const p: Record<string, string | number> = { workspace_id: workspaceId };
  const from = parseDay(q.startDate);
  const to = parseDay(q.endDate);
  if (from) p.date_from = from;
  if (to) p.date_to = to;
  if (q.platform && q.platform !== 'all') p.platform = q.platform;
  if (q.visitorType && q.visitorType !== 'all') p.visitor_type = q.visitorType;
  const code = q.statusCode && q.statusCode !== 'all' ? parseInt(q.statusCode, 10) : NaN;
  if (Number.isFinite(code)) p.status_code = code;
  const search = q.search?.trim().slice(0, 200);
  if (search) p.search = search;
  return p;
}

export interface LogPage {
  logs: (LogRow & { id: string })[]
  totalCount: number
  page: number
  limit: number
  totalPages: number
}

export async function loadTrafficLog(workspaceId: string, q: LogQuery & { page?: number; limit?: number; now?: number }): Promise<LogPage> {
  const page = Math.max(1, Math.floor(Number(q.page) || 1));
  const limit = Math.min(MAX_LOG_PAGE, Math.max(1, Math.floor(Number(q.limit) || 25)));
  const offset = (page - 1) * limit;
  const filters = logFilterParams(workspaceId, q);

  const compute = async (): Promise<LogPage> => {
    // The count is its own call: the page read stops at LIMIT, so it cannot carry the total.
    const [rows, count] = await Promise.all([
      queryPipe<LogRow>('ai_traffic_audit_logs', { ...filters, limit, offset }),
      queryPipe<{ total_rows: number }>('ai_traffic_audit_logs', { ...filters, count_only: 1 }),
    ]);
    const totalCount = Number(count[0]?.total_rows) || 0;
    return {
      logs: rows.map((r, i) => ({ id: `${r.visited_at}_${offset + i}`, ...r })),
      totalCount, page, limit, totalPages: Math.ceil(totalCount / limit),
    };
  };

  // Open-ended or reaching today: always fresh.
  const live = !filters.date_to || windowIsLive(String(filters.date_to), q.now);
  if (live) return compute();
  return withViewCache({
    workspaceId,
    domain: 'traffic',
    view: 'ai-traffic-log',
    params: { ...filters, limit, offset },
    isEmpty: (v) => v.totalCount === 0,
    compute,
  });
}

// CSV export: every matching row, not just the page on screen.

/** Rows fetched per pipe call while exporting. */
const EXPORT_BATCH = 5_000;
/** Hard ceiling on one export, so a year of a busy site cannot hold a function for minutes. */
const EXPORT_MAX_ROWS = 100_000;

const LOG_CSV_HEADERS = ['Date Visited (UTC)', 'Method', 'Status', 'IP', 'Path', 'Country', 'Platform', 'Bot Type', 'Bot', 'Verified'];

/** RFC 4180 quoting, so a path or bot name with a comma or quote cannot shift later columns. */
export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 2026-09-29 10:04:00 (Tinybird DateTime, UTC) -> "29 Sep 2026, 10:04" as the table shows it. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function formatVisitedAt(raw: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(raw ?? '');
  if (!m) return raw ?? '';
  return `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}, ${m[4]}:${m[5]}`;
}

export function logCsvLine(log: LogRow): string {
  return [
    formatVisitedAt(log.visited_at),
    'GET',
    log.status_code || 'N/A',
    log.ip_hash || 'N/A',
    log.page_path,
    log.country || 'N/A',
    log.bot_platform || (log.visitor_type === 'human' ? 'Human' : 'Unknown'),
    botTypeStyle(log.bot_type || botCategory(log.visitor_type, log.bot_name)).label,
    log.bot_name || (log.visitor_type === 'human' ? 'Human Visitor' : 'Unknown'),
    log.bot_verification || '',
  ].map(csvCell).join(',');
}

/**
 * Stream every matching row as CSV, newest first, EXPORT_BATCH rows per pipe call. The filters are
 * pinned to an end date so rows landing mid-export cannot shift the offsets and duplicate a row.
 */
export function trafficLogCsvStream(workspaceId: string, q: LogQuery, now = Date.now()): ReadableStream<Uint8Array> {
  const filters = logFilterParams(workspaceId, q);
  if (!filters.date_to) filters.date_to = todayUtc(now);
  const enc = new TextEncoder();
  let offset = 0;
  let started = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!started) {
        started = true;
        controller.enqueue(enc.encode(LOG_CSV_HEADERS.join(',') + '\n'));
        return;
      }
      if (offset >= EXPORT_MAX_ROWS) { controller.close(); return; }
      try {
        const limit = Math.min(EXPORT_BATCH, EXPORT_MAX_ROWS - offset);
        const rows = await queryPipe<LogRow>('ai_traffic_audit_logs', { ...filters, limit, offset });
        if (rows.length) controller.enqueue(enc.encode(rows.map(logCsvLine).join('\n') + '\n'));
        offset += rows.length;
        if (rows.length < limit) controller.close();
      } catch (e) {
        controller.error(e);
      }
    },
  });
}
