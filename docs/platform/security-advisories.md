# Dependency security advisories

What `npm audit` reports that is accepted on purpose, and the major upgrades not yet taken.
Update this file whenever an advisory is fixed, accepted or newly raised. CI fails only on critical
runtime advisories (`npm audit --omit=dev --audit-level=critical`); everything below that is triaged here.

## Accepted

### Tiptap `mergeAttributes` prototype key (2 moderate)

- Advisory: [GHSA-cp6q-959q-f8rh](https://github.com/advisories/GHSA-cp6q-959q-f8rh). `mergeAttributes()`
  turns an own `__proto__` key into inherited DOM attributes. Affects every `@tiptap/core` up to
  3.30.3, so the whole 2.x line; fixed only in 3.31.3. `@tiptap/starter-kit` is flagged through core.
- Why accepted: the fix needs the Tiptap 2 to 3 migration (planned, see
  "Deferred major upgrades" below). To reach the bug, an attacker needs a node's attribute object to
  carry an own `__proto__` key. The editors load Markdown (documents are Markdown source of truth)
  and HTML through each extension's `parseHTML`, which builds attribute objects from named
  attributes only, not from raw JSON. The editor is only reachable by signed-in workspace members
  editing their own workspace's content.
- Revisit: when the Tiptap 3 migration lands, or if anything starts calling `setContent` with
  ProseMirror JSON that came from outside the workspace.

## Deferred major upgrades

Major versions not yet taken, and why. Renovate (`renovate.json`) opens one PR
per major so each can be done on its own.

- **Tiptap 2 to 3** (`@tiptap/*`, also clears the advisory above). Editor rewrite risk: StarterKit
  bundles Link/Underline, `@tiptap/extension-table*` and `text-style` exports moved, `history` became
  `undo-redo`, `tippy.js` menus replaced by Floating UI, and `tiptap-markdown` 0.8 targets Tiptap 2.
  Needs hands-on testing of the article editor, the instructions editor and mentions.
  Guide: https://tiptap.dev/docs/guides/upgrade-tiptap-v2
- **Inngest 3 to 4**. Not mechanical: the middleware API is rewritten (`src/inngest/error-middleware.ts`),
  triggers move into the options object of every `createFunction` (~60 functions), `EventSchemas` is
  replaced, serve options move to the client, the default mode becomes `cloud` (local dev needs
  `isDev`/`INNGEST_DEV=1`), and checkpointing plus optimized parallelism turn on by default, which
  changes step semantics on serverless. Do it as its own change with a staging run.
  Guide: https://www.inngest.com/docs/reference/typescript/v4/migrations/v3-to-v4
- **zod 3 to 4**. `ai`, `@ai-sdk/*`, `@modelcontextprotocol/sdk`, `inngest` and `chat` all accept
  zod 3.25 or 4, so dependencies do not block it. The app does: a trial install gave 322 type errors,
  rooted in `z.ZodTypeDef` (`src/lib/ops/types.ts`), `z.AnyZodObject` and `ZodEffects` introspection
  in the API/MCP pipeline (`src/lib/api/*`), single-argument `z.record`, and `zod-to-json-schema`
  (`src/lib/api/openapi.ts`, to be replaced by `z.toJSONSchema`). The runtime introspection and error
  shapes in the public API are not covered by the type checker, so this needs its own pass with API
  and MCP contract tests. Until then zod 3.25.76 stays; its `zod/v4` subpath allows migrating file by
  file. Guide: https://zod.dev/v4/changelog
- **ESLint 9 to 10**. Blocked upstream: `eslint-plugin-react`, `eslint-plugin-import` and
  `eslint-plugin-jsx-a11y` (pulled in by `eslint-config-next`) do not declare ESLint 10 support yet.
- **TypeScript 6/7**. On 5.9.3, the latest 5.x. `typescript-eslint` supports `<6.1`, and 6.0 deprecates `baseUrl`, which `tsconfig.json` uses.
