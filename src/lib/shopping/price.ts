/**
 * Money parsing for shopping cards. Bright Data ships prices as display strings only ("$191.00",
 * "£1,299", "$189–$244"), with no numeric or currency fields, so we parse. Dependency-free and
 * deterministic. See docs/features/shopping-visibility.md.
 */

export interface ParsedPrice {
  amount: number;        // headline / first value (0 if unparseable)
  min: number;           // low end of a range, else == amount
  max: number;           // high end of a range, else == amount
  currency: string;      // ISO 4217 (USD/GBP/EUR/JPY/...); '' if unknown
}

// Symbol -> ISO 4217. Order matters only for display; lookup is exact.
const SYMBOL_TO_ISO: Record<string, string> = {
  '$': 'USD',
  '£': 'GBP',
  '€': 'EUR',
  '¥': 'JPY',
  '₹': 'INR',
  '₩': 'KRW',
  '₽': 'RUB',
  '₺': 'TRY',
  '₪': 'ILS',
  'R$': 'BRL',
  'C$': 'CAD',
  'A$': 'AUD',
  'CHF': 'CHF',
  'kr': 'SEK',
};

// 3-letter ISO codes that may appear inline (e.g. "USD 191.00", "191 EUR").
const ISO_RE = /\b(USD|GBP|EUR|JPY|INR|KRW|RUB|TRY|ILS|BRL|CAD|AUD|CHF|SEK|NOK|DKK|PLN|MXN|SGD|HKD|NZD|ZAR|CNY|AED)\b/i;

/** Detect the currency from a raw price string. Returns ISO code or ''. */
function detectCurrency(raw: string): string {
  const iso = raw.match(ISO_RE);
  if (iso) return iso[1].toUpperCase();
  // multi-char symbols first (C$, A$, R$) then single
  for (const sym of ['R$', 'C$', 'A$', 'CHF', 'kr']) {
    if (raw.includes(sym)) return SYMBOL_TO_ISO[sym];
  }
  for (const sym of ['$', '£', '€', '¥', '₹', '₩', '₽', '₺', '₪']) {
    if (raw.includes(sym)) return SYMBOL_TO_ISO[sym];
  }
  return '';
}

/** Extract all numeric values from a price string, handling thousands separators and decimals. */
function extractNumbers(raw: string): number[] {
  // Grab number-like tokens (1,299.00 | 1299 | 1.299,00 European). Normalize separators.
  const tokens = raw.match(/\d[\d.,]*\d|\d/g) ?? [];
  const out: number[] = [];
  for (const t of tokens) {
    let s = t;
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > -1 && lastDot > -1) {
      // whichever is rightmost is the decimal separator; the other is thousands
      if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (lastComma > -1) {
      // comma only: decimal if exactly 2 trailing digits, else thousands
      s = /,\d{2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else {
      s = s.replace(/,/g, '');
    }
    const n = parseFloat(s);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/**
 * Parse a single display price string like "$191.00" or a range "$189–$244".
 * Returns zeros + '' currency when nothing parseable is found.
 */
export function parsePrice(input?: string | null): ParsedPrice {
  const raw = (input ?? '').trim();
  if (!raw) return { amount: 0, min: 0, max: 0, currency: '' };
  const currency = detectCurrency(raw);
  const nums = extractNumbers(raw);
  if (nums.length === 0) return { amount: 0, min: 0, max: 0, currency };
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  return { amount: nums[0], min, max, currency };
}

/**
 * Compute headline + min/max + currency for a product across its purchasing_options.
 * Headline = the card's own `price` (falls back to cheapest option). min/max span all option prices.
 * Currency comes from the headline first, then any option that has one.
 */
export function priceStatsFromOptions(
  headline?: string | null,
  optionPriceStrings: Array<string | null | undefined> = [],
): ParsedPrice {
  const head = parsePrice(headline);
  const opts = optionPriceStrings.map((s) => parsePrice(s)).filter((p) => p.amount > 0);
  const allValues = [head, ...opts].flatMap((p) => (p.amount > 0 ? [p.min, p.max] : []));
  const currency = head.currency || opts.find((p) => p.currency)?.currency || '';
  if (allValues.length === 0) return { amount: head.amount, min: head.min, max: head.max, currency };
  return {
    amount: head.amount > 0 ? head.amount : Math.min(...allValues),
    min: Math.min(...allValues),
    max: Math.max(...allValues),
    currency,
  };
}
