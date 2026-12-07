import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { OUT_PIPES, OUT_REGISTRY, OUT_SCHEMA, compilePipes, compileSchema, listDatasources, renderModules, renderSchemaModule } from '../../../../scripts/analytics/build-pipes';

/**
 * The runtime reads pipes from the generated modules, never from tinybird/. A .pipe edit without a
 * rebuild would leave the ClickHouse renderer and the endpoint names behind the deployed pipes, and
 * a .datasource edit would leave the ClickHouse schema behind Tinybird's.
 * Fix with `npx tsx scripts/analytics/build-pipes.ts`.
 */
const TB = path.join(__dirname, '../../../../tinybird');

describe('generated pipe modules', () => {
  const defs = compilePipes(TB);
  const modules = renderModules(defs, listDatasources(TB));

  it('pipes.generated.ts matches tinybird/', () => {
    expect(readFileSync(OUT_PIPES, 'utf8') === modules.pipes).toBe(true);
  });

  it('pipe-registry.generated.ts matches tinybird/', () => {
    expect(readFileSync(OUT_REGISTRY, 'utf8')).toBe(modules.registry);
  });

  it('clickhouse-schema.generated.ts matches tinybird/', () => {
    expect(readFileSync(OUT_SCHEMA, 'utf8') === renderSchemaModule(compileSchema(TB, defs))).toBe(true);
  });
});
