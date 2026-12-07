import { existsSync } from 'node:fs';
import type { KnipConfig } from 'knip';

// Entries under ee/ and Orchly Cloud's edge functions exist only in Orchly's own repository.
const paid = existsSync('ee');

const config: KnipConfig = {
  entry: [
    'scripts/**/*.{ts,mts,mjs}',
    'src/lib/edition/community/*.ts',
    'src/lib/results/duckdb-unavailable.ts',
    'open-next.config.ts',
    ...(paid ? ['ee/scripts/**/*.{ts,mts,mjs}', 'ee/codegen.mjs', 'ee/**/services/*/{index.ts,vite.config.mts}'] : []),
  ],
  ignore: [
    'wordpress-plugin/**',
    'packages/create-orchly/lib/*.d.mts',
    ...(existsSync('supabase/functions') ? ['supabase/functions/**'] : []),
  ],
};

export default config;
