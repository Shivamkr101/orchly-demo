import { describe, expect, it, vi } from 'vitest';
import type { Db } from '@/lib/supabase/db';
import { normalizeBrightdataShopping, parseMerchantLine } from '../normalize';
import { MerchantResolver } from '../merchant-resolver';

describe('parseMerchantLine', () => {
  it('reads the merchant under a card and the "+ others" flag', () => {
    expect(parseMerchantLine('euronics.it + altri')).toEqual({ website: 'euronics.it', domain: 'euronics.it', more: true });
    expect(parseMerchantLine('ZefiroPiscine + altri')).toEqual({ website: 'ZefiroPiscine', domain: undefined, more: true });
    expect(parseMerchantLine('Amazon.it + 3 more')).toEqual({ website: 'Amazon.it', domain: 'amazon.it', more: true });
    expect(parseMerchantLine('Beatbot Italy')).toEqual({ website: 'Beatbot Italy', domain: undefined, more: false });
  });
  it('drops leading dashes and keeps the domain from "Name - domain"', () => {
    expect(parseMerchantLine('– Zefiro Piscine')).toEqual({ website: 'Zefiro Piscine', domain: undefined, more: false });
    expect(parseMerchantLine('Decathlon IT - decathlon.it + altri')).toEqual({ website: 'Decathlon IT', domain: 'decathlon.it', more: true });
    expect(parseMerchantLine('Amazon.it - Seller')).toEqual({ website: 'Amazon.it', domain: 'amazon.it', more: false });
  });
  it('keeps a plus that is part of the name, and rejects empties', () => {
    expect(parseMerchantLine('Canal+')?.website).toBe('Canal+');
    expect(parseMerchantLine('')).toBeNull();
    expect(parseMerchantLine(null)).toBeNull();
    expect(parseMerchantLine(' + altri')).toBeNull();
  });
});

describe('normalizeBrightdataShopping', () => {
  it('uses the card merchant line when purchasing_options is empty', () => {
    const [p] = normalizeBrightdataShopping([
      { title: 'Aiper Scuba S1', price: '528,00 €', purchasing_options: null, merchants: 'euronics.it + altri' },
    ]);
    expect(p.options).toEqual([{ website: 'euronics.it', priceString: '528,00 €', buyLink: '', domain: 'euronics.it', more: true }]);
  });
  it('prefers purchasing_options when present, and treats a domain label as a domain', () => {
    const [p] = normalizeBrightdataShopping([
      { title: 'Zefiro Piscine', purchasing_options: [{ website: 'zefiropiscine.it', price_string: null, buy_link: null }], merchants: 'zefiropiscine.it' },
    ]);
    expect(p.options).toEqual([{ website: 'zefiropiscine.it', priceString: '', buyLink: '', domain: 'zefiropiscine.it' }]);
  });
  it('leaves a card with no merchant at all without options', () => {
    const [p] = normalizeBrightdataShopping([{ title: 'Dolphin E20', merchants: null }]);
    expect(p.options).toEqual([]);
  });
});

type FakeRow = Record<string, string | null>;
interface FakeQuery {
  select(): FakeQuery;
  eq(): FakeQuery;
  order(): FakeQuery;
  range(): Promise<{ data: FakeRow[]; error: null }>;
  upsert(): Promise<{ error: null }>;
}

function fakeSupabase(merchants: FakeRow[], aliases: FakeRow[] = []) {
  const from = vi.fn((table: string) => {
    const rows = table === 'workspace_merchants' ? merchants : table === 'workspace_merchant_aliases' ? aliases : [];
    const q: FakeQuery = {
      select: () => q, eq: () => q, order: () => q,
      range: async () => ({ data: rows, error: null }),
      upsert: async () => ({ error: null }),
    };
    return q;
  });
  const rpc = vi.fn(async () => ({ data: 'new-id', error: null }));
  // Only the calls MerchantResolver makes are faked.
  return { from, rpc } as unknown as Db;
}

describe('MerchantResolver', () => {
  it('rolls a name-only merchant up to the retailer whose domain stem matches', async () => {
    const sb = fakeSupabase([{ id: 'zef', canonical_name: 'zefiropiscine.it', primary_domain: null }]);
    const r = new MerchantResolver(sb, 'ws');
    expect((await r.resolve('ZefiroPiscine', null))?.merchantId).toBe('zef');
    expect((await r.resolve('Zefiro Piscine', null))?.merchantId).toBe('zef');
    expect((await r.resolve('zefiropiscine.it', 'zefiropiscine.it'))?.merchantId).toBe('zef');
    expect(sb.rpc).not.toHaveBeenCalled();
  });
  it('creates a new merchant when nothing matches', async () => {
    const sb = fakeSupabase([{ id: 'zef', canonical_name: 'zefiropiscine.it', primary_domain: null }]);
    const r = new MerchantResolver(sb, 'ws');
    expect((await r.resolve('euronics.it', 'euronics.it'))?.merchantId).toBe('new-id');
  });
});

describe('product identity for ChatGPT search links', async () => {
  const { productId, normalizeProductUrl } = await import('../identity');
  it('does not key products on chatgpt.com search links', () => {
    const a = 'https://chatgpt.com/?hints=search&q=Aiper+Scuba+S1';
    const b = 'https://chatgpt.com/?hints=search&q=Hayward+TigerShark+XL-QC';
    expect(normalizeProductUrl(a)).toBeNull();
    expect(productId('brand-a', 'aiper scuba s1', null, a)).not.toBe(productId('brand-h', 'hayward tigershark xl qc', null, b));
    expect(productId('brand-a', 'aiper scuba s1', null, a)).toBe(productId('brand-a', 'aiper scuba s1', null, null));
  });
  it('still keys on real product pages', () => {
    expect(normalizeProductUrl('https://www.zefiropiscine.it/p/robot-x/?utm_source=chatgpt.com')).toBe('zefiropiscine.it/p/robot-x');
  });
});
