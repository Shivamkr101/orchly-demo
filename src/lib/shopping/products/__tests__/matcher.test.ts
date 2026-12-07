import { describe, expect, it } from 'vitest';
import { ProductMatcher } from '../matcher';
import { productKey, productTokens, urlKey } from '../tokens';
import { parseDelimited, parseMerchantFeed, parseOrchlyCsv, parseMoney } from '../../catalog/parse';

const NOVAFIT = 'brand-novafit';
const catalog = [
  { id: 'c1', brand_id: NOVAFIT, brand_name: 'Novafit', title: 'Athlete Stack: Men', url_key: 'novafit.example/products/athlete-stack-men', skus: ['48213'] },
  { id: 'c2', brand_id: NOVAFIT, brand_name: 'Novafit', title: 'Athlete Stack: Women', url_key: null, skus: [] },
  { id: 'c3', brand_id: NOVAFIT, brand_name: 'Novafit', title: 'Designer Protein Pancake & Waffle Mix', url_key: null, skus: [] },
  { id: 'c4', brand_id: NOVAFIT, brand_name: 'Novafit', title: 'Designer Whey Protein', url_key: null, skus: [] },
  { id: 'c5', brand_id: NOVAFIT, brand_name: 'Novafit', title: 'Magnesiumbisglycinat Kapseln', url_key: null, skus: [] },
  { id: 'c6', brand_id: NOVAFIT, brand_name: 'Novafit', title: 'Transparent Shaker 600ml', url_key: null, skus: [] },
  { id: 'c7', brand_id: NOVAFIT, brand_name: 'Novafit', title: 'Vitamin D3 + K2 Tropfen für Nährstoffe', url_key: null, skus: [] },
];

function matcher() {
  const m = new ProductMatcher(NOVAFIT);
  m.addCatalog(catalog);
  return m;
}

describe('product tokens', () => {
  it('folds diacritics and keeps non-ASCII letters', () => {
    expect(productKey('Nährstoffe für Sportler')).toBe('nahrstoffe fur sportler');
  });
  it('joins a number to its unit', () => {
    expect(productTokens('Shaker 600 ml')).toContain('600ml');
    expect(productTokens('Magnesium 200 mg')).toContain('200mg');
  });
  it('drops the brand and stopwords', () => {
    expect(productTokens('Novafit Designer Whey for Men', 'Novafit')).toEqual(['designer', 'whey', 'men']);
  });
  it('collapses Shopify collection paths to the product path', () => {
    expect(urlKey('https://www.novafit.example/collections/vitals/products/athlete-stack-men?variant=1')).toBe('novafit.example/products/athlete-stack-men');
  });
});

describe('ProductMatcher.matchCatalog', () => {
  it('matches a short AI name to the full catalog title', () => {
    expect(matcher().matchCatalog({ brandId: NOVAFIT, brandName: 'Novafit', name: 'Novafit Designer Protein Pancake' })?.canonicalId).toBe('c3');
  });
  it('matches by product page URL first', () => {
    const r = matcher().matchCatalog({ brandId: null, brandName: null, name: 'something else', link: 'https://novafit.example/collections/x/products/athlete-stack-men' });
    expect(r).toMatchObject({ canonicalId: 'c1', method: 'url' });
  });
  it('matches a SKU named in the answer', () => {
    expect(matcher().matchCatalog({ brandId: NOVAFIT, brandName: 'Novafit', name: 'Novafit item 48213' })).toMatchObject({ canonicalId: 'c1', method: 'sku' });
  });
  it('tells Men from Women', () => {
    expect(matcher().matchCatalog({ brandId: NOVAFIT, brandName: 'Novafit', name: 'Athlete Stack Women' })?.canonicalId).toBe('c2');
  });
  it('leaves an ambiguous name unmatched rather than guessing', () => {
    expect(matcher().matchCatalog({ brandId: NOVAFIT, brandName: 'Novafit', name: 'Novafit Athlete Stack' })).toBeNull();
  });
  it('treats a different size as a different product', () => {
    expect(matcher().matchCatalog({ brandId: NOVAFIT, brandName: 'Novafit', name: 'Novafit Transparent Shaker 1l' })).toBeNull();
    expect(matcher().matchCatalog({ brandId: NOVAFIT, brandName: 'Novafit', name: 'Novafit Transparent Shaker 600 ml' })?.canonicalId).toBe('c6');
  });
  it('matches German names with or without umlauts', () => {
    expect(matcher().matchCatalog({ brandId: NOVAFIT, brandName: 'Novafit', name: 'Novafit Magnesiumbisglycinat Kapseln' })?.canonicalId).toBe('c5');
    expect(matcher().matchCatalog({ brandId: NOVAFIT, brandName: 'Novafit', name: 'Vitamin D3 K2 Tropfen Nahrstoffe' })?.canonicalId).toBe('c7');
  });
  it('never matches another brand’s product', () => {
    expect(matcher().matchCatalog({ brandId: 'brand-other', brandName: 'Optimum', name: 'Designer Whey Protein' })).toBeNull();
  });
  it('tries the own catalog at a higher bar when the brand is unknown', () => {
    expect(matcher().matchCatalog({ brandId: null, brandName: null, name: 'Designer Protein Pancake & Waffle Mix' })?.canonicalId).toBe('c3');
    expect(matcher().matchCatalog({ brandId: null, brandName: null, name: 'Protein Pancake' })).toBeNull();
  });
});

describe('ProductMatcher.matchSeen', () => {
  it('clusters two names for the same competitor product, pointing at the root', () => {
    const m = new ProductMatcher(NOVAFIT);
    m.addSeen('s1', 'b-sunleaf', 'Sunleaf', 'Sunleaf High Absorption Magnesium Glycinate 200 mg');
    const r = m.matchSeen({ seenId: 's2', brandId: 'b-sunleaf', brandName: 'Sunleaf', name: 'Sunleaf Magnesium Glycinate High Absorption 200mg Capsules' });
    expect(r).toMatchObject({ canonicalId: 's1', isCatalog: false });
  });
  it('does not cluster different products of a brand', () => {
    const m = new ProductMatcher(NOVAFIT);
    m.addSeen('s1', 'b-sunleaf', 'Sunleaf', 'Sunleaf Magnesium Glycinate 200 mg');
    expect(m.matchSeen({ seenId: 's2', brandId: 'b-sunleaf', brandName: 'Sunleaf', name: 'Sunleaf Vitamin D3 2000 IU' })).toBeNull();
  });
});

describe('catalog parsing', () => {
  it('parses quoted CSV with embedded commas and newlines', () => {
    expect(parseDelimited('a,b\n"x, y","line1\nline2"\n')).toEqual([['a', 'b'], ['x, y', 'line1\nline2']]);
  });
  it('reads the Orchly/Peec CSV columns', () => {
    const r = parseOrchlyCsv('title,brand,price,currency,imageLink,category\nAthlete Stack: Men,Novafit,31.90,EUR,https://i/x.jpg,Vitals > Stacks\n');
    expect(r.items[0]).toMatchObject({ title: 'Athlete Stack: Men', brand: 'Novafit', price: 31.9, currency: 'EUR', imageUrl: 'https://i/x.jpg', categories: ['Vitals > Stacks'] });
  });
  it('rejects a CSV without title and brand', () => {
    expect(parseOrchlyCsv('name,price\nx,1\n').items).toHaveLength(0);
  });
  it('groups Merchant Center variants by item_group_id', () => {
    const feed = 'id\titem_group_id\ttitle\tbrand\tprice\tproduct_type\n1\tg1\tWhey Vanilla 1kg\tESN\t29.90 EUR\tProtein > Whey\n2\tg1\tWhey Chocolate 1kg\tESN\t31.90 EUR\tProtein > Whey\n';
    const r = parseMerchantFeed(feed);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ title: 'Whey 1kg', price: 29.9, priceMax: 31.9, currency: 'EUR', variantCount: 2, categories: ['Protein > Whey'] });
  });
  it('parses European and US money', () => {
    expect(parseMoney('1.299,00 EUR')).toEqual({ amount: 1299, currency: 'EUR' });
    expect(parseMoney('$59.00')).toEqual({ amount: 59, currency: 'USD' });
  });
});

describe('ProductMatcher.matchSeen near misses', () => {
  it('does not cluster a glycinate with a citrate', () => {
    const m = new ProductMatcher(null);
    m.addSeen('s1', 'b-sunleaf', 'Sunleaf', 'Sunleaf Magnesium Glycinate');
    expect(m.matchSeen({ seenId: 's2', brandId: 'b-sunleaf', brandName: 'Sunleaf', name: 'Sunleaf Magnesium Citrate' })).toBeNull();
  });
  it('does not cluster a bare category word into a product', () => {
    const m = new ProductMatcher(null);
    m.addSeen('s1', 'b-sunleaf', 'Sunleaf', 'Sunleaf Magnesium Glycinate 200 mg');
    expect(m.matchSeen({ seenId: 's2', brandId: 'b-sunleaf', brandName: 'Sunleaf', name: 'Sunleaf Magnesium' })).toBeNull();
  });
});

describe('storeOrigin', () => {
  it('normalizes a store address', async () => {
    const { storeOrigin } = await import('../../catalog/parse');
    expect(storeOrigin('novafit.example/')).toBe('https://novafit.example');
    expect(storeOrigin('https://Shop.Example.co.uk/collections/all')).toBe('https://shop.example.co.uk');
  });
  it('refuses internal addresses', async () => {
    const { storeOrigin } = await import('../../catalog/parse');
    for (const bad of ['localhost', 'http://127.0.0.1', '169.254.169.254', 'http://[::1]', 'db.internal', 'intranet']) {
      expect(() => storeOrigin(bad)).toThrow();
    }
  });
});

describe('ProductMatcher catalog: product lines, accessories, variants', () => {
  const cat = (id: string, brand: string, title: string) => ({ id, brand_id: `b-${brand}`, brand_name: brand, title, url_key: null, skus: [] });
  const m = new ProductMatcher(null);
  m.addCatalog([
    cat('sx20', 'Maytronics', 'Dolphin SX20 Digital - Robot Elettrico Pulitore per Piscina fino a 10 Mt - FONDO + PARETI'),
    cat('cart', 'Maytronics', '4 Cartucce Filtro Gradazione Grande per Robot Piscina Maytronics Dolphin Poolstyle Liberty 200 SX 20 SX20'),
    cat('lock', 'Maytronics', 'Chiave Blocco Girante Ventola Impeller Safety Locker Robot Piscina Maytronics Dolphin Liberty 400'),
    cat('ts-pvc', 'Hayward', 'Hayward TigerShark XL QC con Spazzole PVC - Robot Elettrico Pulitore per Piscina fino a 12 Mt'),
    cat('ts-wonder', 'Hayward', 'Hayward TigerShark XL QC con Spazzole Wonder - Robot Elettrico Pulitore per Piscina fino a 12 Mt'),
    cat('handle', 'Hayward', 'Manico per Robot Pulitore Piscina Hayward Aquavac 300 / QC / Drive / TigerShark XL'),
  ]);
  it('finds a product line filed under its maker ("Dolphin" in the Maytronics catalog)', () => {
    expect(m.matchCatalog({ brandId: 'b-Dolphin', brandName: 'Dolphin', name: 'Dolphin SX20' })?.canonicalId).toBe('sx20');
  });
  it('does not match a spare part or accessory for the product', () => {
    expect(m.matchCatalog({ brandId: 'b-Dolphin', brandName: 'Dolphin', name: 'Dolphin Liberty 400' })).toBeNull();
  });
  it('picks one listing when two variants both contain the whole name', () => {
    expect(m.matchCatalog({ brandId: 'b-Hayward', brandName: 'Hayward', name: 'Hayward TigerShark XL-QC' })?.canonicalId).toMatch(/^ts-/);
  });
});
