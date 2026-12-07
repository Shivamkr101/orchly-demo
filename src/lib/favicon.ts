/**
 * Favicon URLs for any domain or page URL, the same everywhere in the app.
 * URLs are deterministic (same domain → same URL) so the browser cache handles
 * HTTP-level caching. We also deduplicate the URL computation in-memory.
 */
import { bareHost } from '@/lib/url';
import { createRegistry } from '@/lib/edition/registry';

/** [domain, path] for sites with no real favicon to fetch, whose mark ships with the app instead. */
export const localFavicons = createRegistry<readonly [string, string]>();

/** [brand name, domain] for brands whose domain is not their name plus .com. */
export const brandDomains = createRegistry<readonly [string, string]>();

// In-memory URL cache — avoids re-parsing/cleaning the same domain many times per render
const faviconUrlCache = new Map<string, string>();

/**
 * Get favicon URL for a domain using Google's favicon service.
 * Results are cached in-memory so repeated calls for the same domain are free.
 */
export function getFaviconUrl(domain: string | null | undefined, size: number = 32): string {
  if (!domain || domain.trim() === '') {
    return '/default-favicon.svg';
  }

  const cacheKey = `${domain}:${size}`;
  const cached = faviconUrlCache.get(cacheKey);
  if (cached) return cached;

  try {
    const cleanDomain = bareHost(domain) ?? domain.trim();
    const bare = cleanDomain.replace(/^help\./, '');
    const local = localFavicons.list().find(([d]) => d === bare)?.[1];
    if (local) {
      faviconUrlCache.set(cacheKey, local);
      return local;
    }

    const faviconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanDomain)}&sz=${size}`;
    faviconUrlCache.set(cacheKey, faviconUrl);
    return faviconUrl;
  } catch {
    // Not a usable domain: the generic icon.
    return '/default-favicon.svg';
  }
}

/**
 * Get favicon URL for a brand name
 * Attempts to map brand name to known domains, otherwise constructs likely domain
 */
export function getBrandFavicon(brandName: string | null | undefined, knownDomain?: string | null, size: number = 32): string {
  if (!brandName || brandName.trim() === '') {
    return '/default-favicon.svg';
  }

  // If we have a known domain, use it
  if (knownDomain) {
    return getFaviconUrl(knownDomain, size);
  }

  // Common brand domain mappings
  const brandDomainMap: Record<string, string> = {
    // E-commerce platforms
    'Shopify': 'shopify.com',
    'BigCommerce': 'bigcommerce.com',
    'WooCommerce': 'woocommerce.com',
    'Magento': 'magento.com',
    'Adobe Commerce': 'magento.com',
    'Wix': 'wix.com',
    'Squarespace': 'squarespace.com',
    'PrestaShop': 'prestashop.com',
    'OpenCart': 'opencart.com',
    
    // PPC/Marketing tools
    'Google Ads': 'ads.google.com',
    'Facebook Ads': 'facebook.com',
    'Microsoft Ads': 'ads.microsoft.com',
    'Bing Ads': 'ads.microsoft.com',
    'Amazon Ads': 'advertising.amazon.com',
    
    // Common tools
    'Adbrew': 'adbrew.io',
    'Teikametrics': 'teikametrics.com',
    'Perpetua': 'perpetua.io',
    'Pacvue': 'pacvue.com',
    'Helium 10': 'helium10.com',
    'Intentwise': 'intentwise.com',
    'Sellics': 'sellics.com',
    'Jungle Scout': 'junglescout.com',
    'AdLabs': 'adlabs.ai',
    'AiHello': 'aihello.com',
    'Adspert': 'adspert.com',
    'BidX': 'bidx.com',
    'Eva AI': 'eva.ai',
    'Scale Insights': 'scaleinsights.com',
  };

  // Try to find exact match (case-insensitive)
  const brandNameLower = brandName.toLowerCase();
  for (const [name, domain] of [...brandDomains.list(), ...Object.entries(brandDomainMap)]) {
    if (name.toLowerCase() === brandNameLower) {
      return getFaviconUrl(domain, size);
    }
  }

  // Fallback: construct likely domain from brand name
  // Remove common suffixes and special characters
  const cleanedName = brandName
    .toLowerCase()
    .replace(/\s+(inc|llc|ltd|limited|corp|corporation)\.?$/i, '')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, '');

  const likelyDomain = `${cleanedName}.com`;
  return getFaviconUrl(likelyDomain, size);
}

/**
 * Get favicon URL from a full URL
 * Extracts the domain and fetches its favicon
 */
export function getFaviconFromUrl(url: string | null | undefined, size: number = 32): string {
  if (!url || url.trim() === '') {
    return '/default-favicon.svg';
  }

  try {
    const urlObj = new URL(url.startsWith('http') ? url : `https://${url}`);
    return getFaviconUrl(urlObj.hostname, size);
  } catch {
    // Not a URL: the generic icon.
    return '/default-favicon.svg';
  }
}

