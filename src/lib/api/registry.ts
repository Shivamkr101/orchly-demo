// Every public endpoint. The REST router, the MCP server's extra tools and the OpenAPI document are
// built from this list: the community edition's endpoints, plus any registered from ee/.
import { createRegistry } from '@/lib/edition/registry';
import type { Endpoint } from './define';
import { accountEndpoints } from './endpoints/account';
import { aiVisibilityEndpoints } from './endpoints/ai-visibility';
import { analyticsEndpoints } from './endpoints/analytics';
import { siteEndpoints } from './endpoints/site';
import { brandBrainEndpoints } from './endpoints/brand-brain';
import { resultEndpoints } from './endpoints/results';
import { savedResultsAvailable } from '@/lib/results/availability';

export const apiEndpoints = createRegistry<Endpoint>();
apiEndpoints.register(
  ...accountEndpoints,
  ...aiVisibilityEndpoints,
  ...analyticsEndpoints,
  ...siteEndpoints,
  ...brandBrainEndpoints,
  ...(savedResultsAvailable ? resultEndpoints : []),
);

let checked = -1;

/** Every endpoint, failing loudly if two collide (checked again whenever one is added). */
export function endpoints(): readonly Endpoint[] {
  const list = apiEndpoints.list();
  if (checked !== apiEndpoints.version()) {
    const ids = new Set<string>();
    const routes = new Set<string>();
    for (const e of list) {
      if (ids.has(e.id)) throw new Error(`[api] duplicate endpoint id ${e.id}`);
      ids.add(e.id);
      const route = `${e.method} ${e.path.replace(/\{\w+\}/g, '{}')}`;
      if (routes.has(route)) throw new Error(`[api] duplicate route ${route}`);
      routes.add(route);
    }
    checked = apiEndpoints.version();
  }
  return list;
}
