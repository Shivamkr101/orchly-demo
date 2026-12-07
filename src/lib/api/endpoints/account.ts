// Who am I, what can I reach, what am I using: the endpoints a client calls first.
import { z } from 'zod';
import { apiHourlyLimit } from '@/lib/entitlements/features';
import { ALL_PLATFORMS, BASE_PLATFORMS, PLATFORM_LABEL } from '@/lib/entitlements/platforms';
import { getCreditStatus } from '@/lib/services/credits';
import { accessibleWorkspaces } from '../auth';
import { bucketShape } from '../ratelimit';
import { todaysUsage } from '../usage';
import { endpoint, int } from '../define';
import { opEndpoint } from '../adapters';
import { workspaceContextOp } from '@/lib/ops/context';
import { ApiError } from '../errors';
import { utcDay } from '@/lib/dates/utc';

const TAG = 'Account';

export const accountEndpoints = [
  opEndpoint(workspaceContextOp, {
    id: 'getContext', method: 'GET', path: '/context', tag: TAG,
    summary: 'One workspace at a glance: brand, competitors, connections, tracking, Site Health, plan and credits',
    scope: 'analytics:read',
  }),
  endpoint({
    id: 'getMe',
    method: 'GET',
    path: '/me',
    tag: TAG,
    summary: 'The credential, its organization, plan, scopes, rate limit and the workspaces it can reach',
    description: 'Call this first to check a key or token works and to find workspace ids.',
    kind: 'read',
    workspace: false,
    input: z.object({}),
    handler: async (_i, ctx) => {
      const workspaces = await accessibleWorkspaces(ctx.principal);
      const limit = apiHourlyLimit(ctx.planName);
      const { data: org } = ctx.organizationId
        ? await ctx.db.from('organizations').select('id, name').eq('id', ctx.organizationId).maybeSingle()
        : { data: null };
      return {
        credential: ctx.principal.type === 'api_key'
          ? { type: 'api_key', id: ctx.principal.apiKeyId, scopes: ctx.principal.scopes, workspace_ids: ctx.principal.keyWorkspaceIds }
          : { type: 'oauth', user_id: ctx.principal.userId, scopes: ['*'] },
        organization: org ?? (ctx.organizationId ? { id: ctx.organizationId } : null),
        plan: ctx.planName,
        rate_limit: { per_hour: limit, burst: bucketShape(limit).burst },
        workspaces: workspaces.map((w) => ({ id: w.id, name: w.name, slug: w.slug })),
      };
    },
  }),

  endpoint({
    id: 'listWorkspaces',
    method: 'GET',
    path: '/workspaces',
    tag: TAG,
    summary: 'Workspaces this credential can reach',
    kind: 'read',
    workspace: false,
    input: z.object({}),
    handler: async (_i, ctx) => ({
      workspaces: (await accessibleWorkspaces(ctx.principal)).map((w) => ({ id: w.id, name: w.name, slug: w.slug })),
    }),
  }),

  endpoint({
    id: 'listPlatforms',
    method: 'GET',
    path: '/platforms',
    tag: TAG,
    summary: 'The AI answer engines Orchly tracks; use these ids as the `platform` filter',
    kind: 'read',
    workspace: false,
    input: z.object({}),
    handler: async () => ({
      platforms: ALL_PLATFORMS.map((id) => ({ id, name: PLATFORM_LABEL[id], included_in_base_plan: BASE_PLATFORMS.includes(id) })),
    }),
  }),

  endpoint({
    id: 'getCredits',
    method: 'GET',
    path: '/credits',
    tag: TAG,
    summary: "The organization's credit balance",
    description: 'Credits are pooled across the organization. Agent runs, research and content briefs spend them.',
    kind: 'read',
    workspace: false,
    input: z.object({}),
    handler: async (_i, ctx) => {
      if (!ctx.organizationId) throw new ApiError('not_found', 'This credential has no organization yet.');
      const s = await getCreditStatus(ctx.db, ctx.organizationId);
      if (!s) throw new ApiError('internal', 'Could not read the credit balance.');
      return { available: s.available, used: s.used, held: s.held, granted: s.granted, monthly_credits: s.monthlyCredits, percent_used: s.pctUsed };
    },
  }),

  endpoint({
    id: 'getUsage',
    method: 'GET',
    path: '/usage',
    tag: TAG,
    summary: 'API and MCP requests by day and route, against the plan limit',
    kind: 'read',
    workspace: false,
    input: z.object({ days: int(1, 90).optional().describe('Days of history, default 30.') }),
    handler: async (input, ctx) => {
      if (!ctx.organizationId) throw new ApiError('not_found', 'This credential has no organization yet.');
      const days = input.days ?? 30;
      const since = utcDay(Date.now() - (days - 1) * 86_400_000);
      const [{ data }, today] = await Promise.all([
        ctx.db.from('api_usage_daily').select('day, route, surface, request_count')
          .eq('organization_id', ctx.organizationId).gte('day', since).order('day', { ascending: false }).limit(5000),
        todaysUsage(ctx.organizationId),
      ]);
      const todayDay = utcDay();
      // Rows written before the rebuild counted URLs, not routes; fold their ids back into {id}.
      const template = (r: string) => r.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '{id}');
      const merged = new Map<string, { day: string; route: string; surface: string; requests: number }>();
      const raw = [
        ...today.map((t) => ({ day: todayDay, route: t.route, surface: t.surface, requests: t.count })),
        ...((data ?? []) as Array<{ day: string; route: string; surface: string; request_count: number }>)
          .map((r) => ({ day: r.day, route: template(r.route), surface: r.surface, requests: Number(r.request_count) || 0 })),
      ];
      for (const r of raw) {
        const k = `${r.day}|${r.surface}|${r.route}`;
        const hit = merged.get(k);
        if (hit) hit.requests += r.requests;
        else merged.set(k, { ...r });
      }
      const rows = [...merged.values()];
      return {
        plan: ctx.planName,
        hourly_limit: apiHourlyLimit(ctx.planName),
        period: { since, days, total_requests: rows.reduce((n, r) => n + r.requests, 0) },
        daily: rows,
      };
    },
  }),
];
