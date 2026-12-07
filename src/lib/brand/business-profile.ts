/** The business profile in Brand Brain: what the business sells, to whom and where. */

type BusinessModel =
  | 'local_service'
  | 'saas'
  | 'ecommerce'
  | 'b2b'
  | 'publisher'
  | 'professional_practice';

interface BusinessOffer {
  name: string;
  description: string;
  /** The page that sells it. Articles link here; an idea that cannot name one is off-business. */
  money_page: string | null;
}

/** What the business sells, to whom, where, and what counts as a customer. */
export interface BusinessProfile {
  business_model: BusinessModel;
  summary: string;
  offers: BusinessOffer[];
  conversion: { action: string; url: string | null };
  market: {
    /** ISO alpha-2. */
    country: string;
    language: string;
    scope: 'local' | 'national' | 'global';
    /** Cities, counties or regions served. Empty unless scope is local. */
    service_area: string[];
  };
  audience: string;
  differentiators: string[];
  /** Brands or products the business sells, installs or is a dealer for. */
  products_carried: string[];
  /** Work the business does not do, so the plan never suggests it (e.g. "interior painting"). */
  not_offered: string[];
  /**
   * The seed phrases the first plan chose, kept so every later plan expands the same subjects and a
   * week's plan does not swing with the model's sampling. Filled in by the plan, not by a person.
   */
  seed_terms?: string[];
}

const MODELS = ['local_service', 'saas', 'ecommerce', 'b2b', 'publisher', 'professional_practice'] as const;
const SCOPES = ['local', 'national', 'global'] as const;
/** An object's fields, or none: what a sanitizer reads from input it does not trust. */
const fields = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strList = (v: unknown, max: number) => (Array.isArray(v) ? v.map((x) => str(x, 200)).filter(Boolean).slice(0, max) : []);
const urlOrNull = (v: unknown) => {
  const s = str(v, 500);
  if (/^https?:\/\/\S+$/.test(s)) return s;
  // "example.com/page" is what people type; it is still the page they mean.
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(s)) return `https://${s}`;
  return null;
};

/**
 * A business profile as a person edited it, coerced to the shape the plan reads. Returns null when
 * it is not a profile at all. Marked edited_by_user, which is what stops a later redraft overwriting it.
 */
export function sanitizeBusinessProfile(input: unknown): (BusinessProfile & { edited_by_user: true }) | null {
  if (!input || typeof input !== 'object') return null;
  const p = input as Record<string, unknown>;
  const offers = (Array.isArray(p.offers) ? p.offers : [])
    .map((o) => fields(o))
    .map((o) => ({ name: str(o.name, 120), description: str(o.description, 400), money_page: urlOrNull(o.money_page) }))
    .filter((o) => o.name)
    .slice(0, 8);
  if (!offers.length) return null;
  const market = fields(p.market);
  const conversion = fields(p.conversion);
  const scope = SCOPES.find((x) => x === market.scope) ?? 'national';
  return {
    business_model: MODELS.find((m) => m === p.business_model) ?? 'b2b',
    summary: str(p.summary, 400),
    offers,
    conversion: { action: str(conversion.action, 200) || 'get in touch', url: urlOrNull(conversion.url) },
    market: {
      country: str(market.country, 2).toUpperCase() || 'US',
      language: str(market.language, 2).toLowerCase() || 'en',
      scope,
      service_area: scope === 'local' ? strList(market.service_area, 16) : [],
    },
    audience: str(p.audience, 400),
    differentiators: strList(p.differentiators, 6),
    products_carried: strList(p.products_carried, 10),
    not_offered: strList(p.not_offered, 8),
    seed_terms: strList(p.seed_terms, 12),
    edited_by_user: true,
  };
}
