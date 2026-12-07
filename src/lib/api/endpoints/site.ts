// The site's pages with their search, analytics and AI numbers side by side (Page 360), its sitemap,
// and search over its own pages. Record operations in lib/ops/records/pages.ts.
import { opEndpoint } from '../adapters';
import type { Endpoint } from '../define';
import type { RecordPage } from '@/lib/ops/records/contract';
import { inspectPageOp, listPagesOp, listSitemapOp } from '@/lib/ops/records/pages';
import { searchSiteOp } from '@/lib/ops/search';

const PAGES = 'Pages';

/** The shape /pages has always answered in, with the cursor to the next page. */
const pagesShape = ({ kind: _k, rows, total, ...r }: RecordPage) => ({ ...r, total_matching: total, complete: !r.next_cursor, pages: rows });

export const siteEndpoints: Endpoint[] = [
  opEndpoint(listPagesOp, {
    id: 'listPages', method: 'GET', path: '/pages', tag: PAGES,
    summary: 'Every page with Search Console, GA4, AI search and health numbers; filter, sort, preset views',
    description: 'Pass `filters` as a JSON array in the query string, or use POST /v1/pages/query with a JSON body.',
    scope: 'analytics:read', shape: pagesShape,
  }),
  opEndpoint(listPagesOp, {
    id: 'queryPages', method: 'POST', path: '/pages/query', tag: PAGES,
    summary: 'The same as GET /pages, with filters in a JSON body',
    scope: 'analytics:read', kind: 'read', shape: pagesShape,
  }),
  opEndpoint(inspectPageOp, {
    id: 'getPage', method: 'GET', path: '/pages/detail', tag: PAGES,
    summary: 'One page in depth: metrics, top queries, prompts that cite it, AI bots, its audit and text',
    scope: 'analytics:read',
  }),

  opEndpoint(searchSiteOp, {
    id: 'searchPages', method: 'GET', path: '/pages/search', tag: PAGES,
    summary: 'Find the site\'s own pages about a topic, by meaning',
    scope: 'analytics:read',
    shape: ({ kind: _k, rows, ...r }) => ({ ...r, matches: rows }),
  }),
  opEndpoint(listSitemapOp, {
    id: 'listSitemapUrls', method: 'GET', path: '/pages/sitemap', tag: PAGES,
    summary: 'URLs in the site\'s sitemap, optionally containing a string',
    scope: 'analytics:read',
    map: (i) => ({ limit: 200, ...i }),
    shape: ({ kind: _k, rows, ...r }) => ({ ...r, count: rows.length, urls: rows }),
  }),
];
