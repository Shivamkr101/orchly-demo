import { describe, expect, it } from 'vitest';
import { pagesParams, toPageRow, MAX_PAGE_ROWS } from '../pages';
import { csvCell, formatVisitedAt, logCsvLine, logFilterParams } from '../audit-log';

describe('pagesParams', () => {
  it('maps table columns to pipe sort keys and falls back to total for anything else', () => {
    expect(pagesParams({ sort: 'aiCitation', dir: 'asc' }).params).toMatchObject({ sort: 'ai_citation', sort_dir: 'asc' });
    expect(pagesParams({ sort: 'total; DROP', dir: 'sideways' }).params).toMatchObject({ sort: 'total', sort_dir: 'desc' });
  });

  it('clamps paging and drops empty filters', () => {
    const p = pagesParams({ limit: 999999, offset: -5, search: '  ', platform: 'all' }).params;
    expect(p.limit).toBe(MAX_PAGE_ROWS);
    expect(p.offset).toBe(0);
    expect(p).not.toHaveProperty('search');
    expect(p).not.toHaveProperty('platform');
    expect(pagesParams({ search: ' /blog ', platform: 'chatgpt' }).params).toMatchObject({ search: '/blog', platform: 'chatgpt' });
  });

  it('turns a pipe row into the table row with changes', () => {
    const r = toPageRow({
      path: '/a', ai_citation: 4, ai_agent: 0, ai_training: 2, ai_indexing: 0, search_indexing: 1, human_referral: 0, total: 7,
      p_ai_citation: 2, p_ai_agent: 0, p_ai_training: 0, p_ai_indexing: 0, p_search_indexing: 2, p_human_referral: 0, p_total: 4, total_rows: 10,
    });
    expect(r).toMatchObject({ path: '/a', aiCitation: 4, aiCitationChange: 100, aiTrainingChange: 100, searchIndexingChange: -50, totalChange: 75, aiAgentChange: 0 });
  });
});

describe('traffic log', () => {
  it('builds filter params from request values, ignoring junk', () => {
    expect(logFilterParams('ws', { startDate: '2026-09-01T00:00:00Z', endDate: 'nope', platform: 'all', statusCode: '404', search: ' gpt ' }))
      .toEqual({ workspace_id: 'ws', date_from: '2026-09-01', status_code: 404, search: 'gpt' });
    expect(logFilterParams('ws', { statusCode: 'abc', visitorType: 'bot' })).toEqual({ workspace_id: 'ws', visitor_type: 'bot' });
  });

  it('quotes CSV cells that would break the columns', () => {
    expect(csvCell('/a,b')).toBe('"/a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe('');
    expect(csvCell(200)).toBe('200');
  });

  it('formats the visit time as the table does', () => {
    expect(formatVisitedAt('2026-09-29 10:04:31')).toBe('29 Sep 2026, 10:04');
  });

  it('writes one line per visit with the category and a human fallback', () => {
    const line = logCsvLine({
      visited_at: '2026-09-29 10:04:31', page_path: '/p,1', page_url: '', visitor_type: 'human', bot_platform: '', bot_name: '',
      bot_type: '', country: 'Germany', status_code: 200, ip_hash: 'abc', referrer: '', user_agent: '', bot_verification: '',
    });
    expect(line).toBe('"29 Sep 2026, 10:04",GET,200,abc,"/p,1",Germany,Human,Human Visit,Human Visitor,');
  });
});
