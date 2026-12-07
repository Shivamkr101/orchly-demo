// Hand-written MCP tools: the ones not in the shared toolset (src/lib/toolset), listed after it.
// Only get_account is left, since it is about the credential rather than a workspace. Each variant
// runs an existing REST endpoint or agent tool through the shared pipeline with its own scope, cost
// and credit check. Catalog design rules (one tool per job, reads apart from changes, one schema per
// variant): docs/features/public-api-and-mcp.md.
import { z } from 'zod';
import type { ApiScope } from '../scopes';
import type { EndpointKind } from '../define';
import type { FeatureKey } from '@/lib/entitlements/features';
import type { UsageFeature } from '@/lib/services/usage-features';

type Target = { tool: string } | { endpoint: string };

export interface Variant {
  /** Discriminator value(s) that select this variant. Several values share one schema (metrics). */
  values: string[];
  /** One line for the model: what this returns or does. */
  describe: string;
  target: Target;
  /** Required for tool targets; endpoint targets default to the endpoint's own. */
  scope?: ApiScope;
  feature?: FeatureKey;
  cost?: number;
  credits?: { feature: UsageFeature; estimate: number };
  kind?: EndpointKind;
  /** Replaces the target's input schema (for targets whose schema is not a plain object). */
  schema?: z.AnyZodObject;
  /** Pass the discriminator value to the target under this field (view "overview" -> metric "overview"). */
  as?: string;
}

export interface CompositeTool {
  name: string;
  title: string;
  description: string;
  /** "view" for read tools, "action" for tools that change things. */
  key: 'view' | 'action';
  variants: Variant[];
}

const ep = (id: string): Target => ({ endpoint: id });

export const MCP_TOOLS: CompositeTool[] = [
  {
    name: 'get_account',
    title: 'Account',
    description: 'The Orchly account behind this connection. Call first when you need a workspace_id.',
    key: 'view',
    variants: [
      { values: ['account'], describe: 'Organization, plan, scopes, rate limit and the workspaces this connection reaches (with ids).', target: ep('getMe') },
      { values: ['credits'], describe: 'Credit balance: available, used and granted this cycle. Check before agent runs or research.', target: ep('getCredits') },
      { values: ['usage'], describe: 'API and MCP requests by day and route against the plan limit.', target: ep('getUsage') },
    ],
  },
];
