import { defineConfig } from 'vitest/config';
import fs from 'node:fs';
import path from 'node:path';

const root = import.meta.dirname;
const editionDir = fs.existsSync(path.resolve(root, 'ee/server.ts'))
  ? path.resolve(root, 'ee')
  : path.resolve(root, 'src/lib/edition/community');

/**
 * The ClickHouse backend suite (tests/clickhouse), against a real server. Not part of `npx vitest
 * run`: it needs CLICKHOUSE_URL and a throwaway CLICKHOUSE_DATABASE (name ending in _test or _ci).
 *   CLICKHOUSE_URL=http://localhost:8123 CLICKHOUSE_DATABASE=orchly_test npx vitest run --config vitest.clickhouse.config.mts
 */
export default defineConfig({
  resolve: { alias: { '@edition': editionDir, '@ee': path.resolve(root, 'ee'), '@': path.resolve(root, './src') } },
  test: {
    environment: 'node',
    include: ['tests/clickhouse/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 300_000,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key',
    },
  },
});
