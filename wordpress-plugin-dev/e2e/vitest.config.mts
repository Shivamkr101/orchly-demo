import path from 'node:path';
import { defineConfig } from 'vitest/config';

const repo = path.resolve(import.meta.dirname, '../..');

/**
 * End-to-end tests for the WordPress plugin against a real WordPress (bash wordpress-plugin-dev/docker.sh up)
 * and a mock Orchly. Files run one at a time: they share one WordPress.
 */
export default defineConfig({
  root: repo,
  resolve: { alias: { '@': path.join(repo, 'src') } },
  test: {
    include: ['wordpress-plugin-dev/e2e/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['wordpress-plugin-dev/e2e/global-setup.ts'],
    setupFiles: ['wordpress-plugin-dev/e2e/setup.ts'],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 300_000,
    reporters: ['verbose'],
  },
});
