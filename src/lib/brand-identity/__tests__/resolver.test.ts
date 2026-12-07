import { describe, expect, it, vi } from 'vitest';
import { BrandResolver, parseBrandSnapshot } from '../resolver';

const BRANDS = [
  ['b1', 'HubSpot', 'hubspot.com', 'own'],
  ['b2', 'Salesforce', 'salesforce.com', 'competitor'],
];
const ALIASES = [
  ['b1', 'app.hubspot.com', 'domain'],
  ['b2', 'SFDC', 'name'],
];

/** A client whose rpc returns `rpc`, and whose table reads page through `tables`. */
function fakeClient(rpc: { data: unknown; error: unknown }, tables: Record<string, unknown[]> = {}) {
  const rpcFn = vi.fn(async () => rpc);
  const from = vi.fn((table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order']) b[m] = () => b;
    b.range = async (lo: number, hi: number) => ({ data: (tables[table] ?? []).slice(lo, hi + 1), error: null });
    return b;
  });
  return { client: { rpc: rpcFn, from } as never, rpcFn, from };
}

describe('parseBrandSnapshot', () => {
  it('decodes the compact array shape', () => {
    const { brands, aliases } = parseBrandSnapshot({ brands: BRANDS, aliases: ALIASES });
    expect(brands[0]).toEqual({ id: 'b1', canonical_name: 'HubSpot', primary_domain: 'hubspot.com', kind: 'own' });
    expect(aliases[1]).toEqual({ brand_id: 'b2', alias: 'SFDC', alias_type: 'name' });
  });

  it('accepts a json string and empty lists', () => {
    expect(parseBrandSnapshot('{"brands":[],"aliases":[]}')).toEqual({ brands: [], aliases: [] });
    expect(parseBrandSnapshot(null)).toEqual({ brands: [], aliases: [] });
  });
});

describe('BrandResolver.load', () => {
  it('loads everything with one RPC and no table reads', async () => {
    const { client, rpcFn, from } = fakeClient({ data: { brands: BRANDS, aliases: ALIASES }, error: null });
    const r = new BrandResolver(client, 'ws1');
    await r.load();
    expect(rpcFn).toHaveBeenCalledWith('brand_resolver_snapshot', { p_workspace_id: 'ws1' });
    expect(from).not.toHaveBeenCalled();
    expect(r.getOwnBrandId()).toBe('b1');
    expect(r.matchExisting(null, 'app.hubspot.com')).toBe('b1');
    expect(r.matchExisting('sfdc', null)).toBe('b2');
  });

  it('falls back to paging when the RPC is not there yet', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client, from } = fakeClient(
      { data: null, error: { message: 'Could not find the function' } },
      {
        workspace_brands: BRANDS.map(([id, canonical_name, primary_domain, kind]) => ({ id, canonical_name, primary_domain, kind })),
        workspace_brand_aliases: ALIASES.map(([brand_id, alias, alias_type]) => ({ brand_id, alias, alias_type })),
      },
    );
    const r = new BrandResolver(client, 'ws1');
    await r.load();
    expect(from).toHaveBeenCalledWith('workspace_brands');
    expect(from).toHaveBeenCalledWith('workspace_brand_aliases');
    expect(r.matchExisting(null, 'salesforce.com')).toBe('b2');
    expect(r.matchExisting('sfdc', null)).toBe('b2');
    warn.mockRestore();
  });
});
