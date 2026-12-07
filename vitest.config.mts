import { defineConfig } from 'vitest/config';
import fs from 'node:fs';
import path from 'node:path';

const root = import.meta.dirname;
// Tests run as the edition a build of this checkout would be: Cloud when ee/ is present.
const paid = fs.existsSync(path.resolve(root, 'ee/server.ts'));
const editionDir = paid ? path.resolve(root, 'ee') : path.resolve(root, 'src/lib/edition/community');

/**
 * Unit tests. Code that only talks to Tinybird or Supabase is verified against real data rather than
 * mocks; the ClickHouse backend has its own suite (vitest.clickhouse.config.mts).
 */
export default defineConfig({
  resolve: { alias: { '@edition': editionDir, '@ee': path.resolve(root, 'ee'), '@': path.resolve(root, './src') } },
  test: {
    environment: 'node',
    include: ['src/**/__tests__/**/*.test.ts', 'ee/**/__tests__/**/*.test.ts', 'packages/**/__tests__/**/*.test.ts'],
    // Placeholders so modules that build a Supabase client at import time can load; tests never call it.
    env: {
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key',
      NEXT_PUBLIC_ORCHLY_EDITION: paid ? 'cloud' : 'community',
    },
    // `npm run test:coverage`. Reported only: CI does not gate on a threshold.
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'html', 'json-summary'],
      reportsDirectory: 'coverage',
      include: ['src/**/*.{ts,tsx}', 'ee/**/*.{ts,tsx}', 'supabase/functions/**/*.ts'],
      exclude: ['src/**/__tests__/**', 'src/types/database.ts', 'src/app/.well-known/**'],
    },
  },
});
