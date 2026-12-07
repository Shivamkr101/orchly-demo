import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findSecretByApiKey, hashIntegrationApiKey } from '../api-key-lookup';

/** A recording stand-in for the PostgREST builder: every filter lands in `calls`. */
function fakeDb(result: { data: unknown; error: unknown }) {
  const calls: unknown[][] = [];
  const builder: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'limit']) {
    builder[m] = (...args: unknown[]) => {
      calls.push([m, ...args]);
      return m === 'limit' ? Promise.resolve(result) : builder;
    };
  }
  const db = { from: (t: string) => { calls.push(['from', t]); return builder; } };
  return { db: db as never, calls };
}

const KEY = 'orchly_cf_Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdoaWprbA';

describe('hashIntegrationApiKey', () => {
  it('matches Postgres encode(extensions.digest(key, sha256), hex)', () => {
    // Value computed on the production database for this exact string, including a non-ASCII byte.
    expect(hashIntegrationApiKey('orchly_tést-Key_1')).toBe(
      'd0667a38263a1a425441eb7017cfecf770f9c28ac45913b9b35ed689dbb4f450',
    );
  });
});

describe('findSecretByApiKey', () => {
  it('filters on the hash and never sends the key', async () => {
    const { db, calls } = fakeDb({ data: [{ id: 's1', workspace_id: 'w1' }], error: null });
    const res = await findSecretByApiKey(db, KEY);
    expect(res).toEqual({ data: { id: 's1', workspace_id: 'w1' }, error: null });
    expect(calls).toContainEqual(['eq', 'secret_hash', hashIntegrationApiKey(KEY)]);
    expect(JSON.stringify(calls)).not.toContain(KEY);
    expect(JSON.stringify(calls)).not.toContain('secret_value');
  });

  it('returns null when nothing matches', async () => {
    const { db } = fakeDb({ data: [], error: null });
    expect((await findSecretByApiKey(db, KEY)).data).toBeNull();
  });

  it('treats two matches as no match', async () => {
    const { db } = fakeDb({ data: [{ id: 'a', workspace_id: 'w1' }, { id: 'b', workspace_id: 'w2' }], error: null });
    expect((await findSecretByApiKey(db, KEY)).data).toBeNull();
  });

  it('passes a database error through', async () => {
    const { db } = fakeDb({ data: null, error: { message: 'boom' } });
    expect(await findSecretByApiKey(db, KEY)).toEqual({ data: null, error: { message: 'boom' } });
  });
});

describe('no plaintext secret filters', () => {
  it('the tracking route does not filter secrets by value', () => {
    const src = readFileSync(join(__dirname, '../../../app/api/ai-traffic/track/route.ts'), 'utf8');
    expect(src).not.toMatch(/eq\(\s*['"]secret_value['"]/);
  });
});
