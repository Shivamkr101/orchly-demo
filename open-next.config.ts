// OpenNext adapter for the Cloudflare Workers deploy (docs/platform/cloudflare.md).
// Pages are dynamic; the incremental cache only holds fetch() responses cached with `revalidate`.
import { defineCloudflareConfig } from '@opennextjs/cloudflare';
import r2IncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache';

export default defineCloudflareConfig({
  incrementalCache: r2IncrementalCache,
});
