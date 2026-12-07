// Traffic and search analytics: AI crawler and referral traffic, Google Search Console, Google
// Analytics 4, Bing and AI shopping. Served by the agent's read tools where one
// exists, and by the Shopping page's own readers otherwise.
import type { Endpoint } from '../define';
import { metricsEndpoint, opEndpoint, opInput } from '../adapters';
import { siteBaselineOp } from '@/lib/ops/context';
import { aiTrafficMetricsOp, bingMetricsOp, googleAnalyticsMetricsOp, searchConsoleMetricsOp, shoppingMetricsOp } from '@/lib/ops/metrics';
import { inspectProductOp, listProductsOp } from '@/lib/ops/records/shopping';

export const analyticsEndpoints: Endpoint[] = [
  metricsEndpoint(aiTrafficMetricsOp, {
    id: 'getAiTraffic', method: 'GET', path: '/ai-traffic/{metric}', tag: 'AI traffic',
    summary: 'AI crawler and AI referral traffic: kpis, timeseries, breakdown (by platform, page, country, bot type, status code), platform_trend, pages',
    scope: 'analytics:read', feature: 'ai_traffic',
  }),

  metricsEndpoint(searchConsoleMetricsOp, {
    id: 'getSearchConsole', method: 'GET', path: '/search-console/{metric}', tag: 'Search',
    summary: 'Google Search Console: pages, queries, timeseries, countries, devices, with filters and trends',
    scope: 'analytics:read',
  }),

  metricsEndpoint(googleAnalyticsMetricsOp, {
    id: 'getGoogleAnalytics', method: 'GET', path: '/google-analytics/{metric}', tag: 'Search',
    summary: 'Google Analytics 4: kpis, timeseries, breakdown by a dimension',
    scope: 'analytics:read',
  }),

  metricsEndpoint(bingMetricsOp, {
    id: 'getBing', method: 'GET', path: '/bing/{metric}', tag: 'Search',
    summary: 'Bing Webmaster Tools: kpis, timeseries, queries, pages',
    scope: 'analytics:read',
  }),

  opEndpoint(siteBaselineOp, {
    id: 'getSiteBaseline', method: 'GET', path: '/site-baseline', tag: 'Search',
    summary: 'One call for the headline picture: Search Console, GA4, AI visibility and site size',
    scope: 'analytics:read',
  }),

  // shopping

  opEndpoint(shoppingMetricsOp, {
    id: 'getShoppingOverview', method: 'GET', path: '/shopping/overview', tag: 'Shopping',
    summary: 'AI shopping: brand visibility, leaderboard, merchants, positions and trend, as on the Shopping page',
    scope: 'analytics:read', feature: 'shopping', cost: 2,
    input: opInput(shoppingMetricsOp).omit({ views: true }),
    map: (input: Record<string, unknown>) => ({ ...input, views: ['overview'] }),
  }),
  opEndpoint(listProductsOp, {
    id: 'listShoppingProducts', method: 'GET', path: '/shopping/products', tag: 'Shopping',
    summary: 'Products AI answers name, with visibility, win rate, position and prices',
    scope: 'analytics:read', feature: 'shopping',
    shape: ({ kind: _k, rows, ...r }) => ({ ...r, products: rows }),
  }),
  opEndpoint(inspectProductOp, {
    id: 'getShoppingProduct', method: 'GET', path: '/shopping/products/{id}', tag: 'Shopping',
    summary: 'One product: trend, related products, and the answers that named it',
    scope: 'analytics:read', feature: 'shopping',
  }),
];
