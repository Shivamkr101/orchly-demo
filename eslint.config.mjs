import js from '@eslint/js';
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

export default [
  {
    ignores: [
      '.next/**',
      // Cloudflare build output and wrangler's local state.
      '.open-next/**',
      '.wrangler/**',
      'node_modules/**',
      'out/**',
      'video/**',
      'wordpress-plugin/**',
      'wordpress-plugin-dev/**',
      'public/**',
      // Generated modules (scripts/codegen/generate-modules.mjs).
      'src/lib/wordpress/plugin-*.generated.ts',
      'ee/**/*.generated.ts',
      // Deno edge functions: their own runtime, globals and import style.
      'supabase/functions/**',
      // Generated: Vercel Workflows step registrations and the Supabase schema types.
      'src/app/.well-known/workflow/**',
      'src/types/database.ts',
      'next-env.d.ts',
    ],
  },
  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
  },
  js.configs.recommended,
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' },
      ],
      // A deliberately swallowed error (best-effort cleanup, optional JSON) is a normal pattern here.
      'no-empty': ['error', { allowEmptyCatch: true }],
      /*
       * eslint-plugin-react-hooks 7 ships the React Compiler's checks in its recommended set. The app
       * does not run the compiler, and these flag code the compiler could not optimise (a loader
       * declared below the effect that calls it, a component picked from a lookup map) far more
       * often than a runtime bug. Hundreds of existing hits, so they stay visible as warnings.
       */
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/static-components': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/use-memo': 'warn',
      'react-hooks/globals': 'warn',
    },
  },
  {
    // New server output goes through src/lib/log.ts. A warning, not an error: ~1000 console calls predate it.
    files: ['src/**/*.{ts,tsx,js,jsx}'],
    rules: { 'no-console': 'warn' },
  },
  {
    // The community edition is built by deleting ee/ and every *.ee.* entry file, so nothing else in
    // src/ may reach into ee/. Paid code plugs in through @edition/* registries instead.
    files: ['src/**/*.{ts,tsx,js,jsx}'],
    ignores: ['src/**/*.ee.ts', 'src/**/*.ee.tsx'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '^(@ee(/|$)|(\\.\\./)+ee(/|$))',
          message: 'Only *.ee.ts / *.ee.tsx entry files may import from ee/. Register paid code through @edition/* instead.',
        }],
      }],
    },
  },
  {
    // Server code and the public API read typed values: unknown and a parse at the boundary, never any
    // (CONTRIBUTING.md). Tests may stub with any.
    files: ['src/lib/**/*.ts', 'src/app/api/**/*.ts'],
    ignores: ['**/__tests__/**'],
    rules: { '@typescript-eslint/no-explicit-any': 'error' },
  },
  {
    // Queries are checked against the generated schema: functions take Db (src/lib/supabase/db.ts),
    // never a bare SupabaseClient.
    files: ['src/**/*.{ts,tsx}', 'ee/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**', 'src/lib/supabase/**', 'ee/scripts/**', 'ee/**/services/**'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: "TSTypeReference[typeName.name='SupabaseClient']",
        message: 'Take Db from @/lib/supabase/db, so queries are checked against the generated schema.',
      }],
    },
  },
  {
    // Server code logs through src/lib/log.ts. These run in the browser too, or before the logger
    // exists (the startup environment check), and keep the console.
    files: ['src/lib/**/*.ts', 'src/app/api/**/*.ts', 'src/inngest/**/*.ts'],
    ignores: [
      '**/__tests__/**', 'src/lib/log.ts', 'src/lib/env.ts', 'src/lib/supabase.ts', 'src/lib/favicon.ts',
      'src/lib/posthog.ts', 'src/lib/onboarding-cache.ts',
    ],
    rules: { 'no-console': 'error' },
  },
  {
    // Browser code takes the same two rules. src/lib/log.ts is server-only (its error path loads
    // posthog-node), so a failure worth recording here goes to posthog.captureException instead.
    files: ['src/components/**/*.{ts,tsx}', 'src/hooks/**/*.{ts,tsx}', 'src/stores/**/*.{ts,tsx}', 'src/app/**/*.{ts,tsx}'],
    ignores: [
      '**/__tests__/**', '**/*.test.{ts,tsx}', 'src/app/api/**',
    ],
    rules: { 'no-console': 'error', '@typescript-eslint/no-explicit-any': 'error' },
  },
  {
    // Paid code follows the same rules as src/lib: typed values and the logger. The CLI scripts print
    // by design, and tests may stub with any.
    files: ['ee/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**', '**/*.test.{ts,tsx}', 'ee/scripts/**'],
    rules: { 'no-console': 'error', '@typescript-eslint/no-explicit-any': 'error' },
  },
  {
    // The logger is the one place that writes to the console.
    files: ['src/lib/log.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // CommonJS config and tooling files.
    files: ['**/*.js', '**/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
];
