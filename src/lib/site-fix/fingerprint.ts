/**
 * Which platform, framework, host and CDN answered one response, from its headers and HTML.
 *
 * Signals, not settings: a page can carry WordPress markup behind a Webflow proxy, so the crawl
 * fingerprints every page and `detect.ts` decides per site and per folder. Pure and cheap: it runs on
 * every page of every crawl.
 */

export interface Fingerprint {
  /** CMS or site builder that produced the page. */
  cms: string[];
  /** Front-end framework that rendered it. */
  framework: string[];
  /** Who served it: the hosting platform or server. */
  host: string[];
  /** CDN in front of it. */
  cdn: string[];
  /** SEO plugin, on WordPress. */
  seoPlugin: string[];
}

export const EMPTY_FINGERPRINT: Fingerprint = { cms: [], framework: [], host: [], cdn: [], seoPlugin: [] };

export function fingerprint(headers: Record<string, string>, html: string): Fingerprint {
  const h = (k: string) => headers[k] ?? '';
  const cms = new Set<string>();
  const framework = new Set<string>();
  const host = new Set<string>();
  const cdn = new Set<string>();
  const seoPlugin = new Set<string>();

  // CDN in front
  if (h('cf-ray') || /cloudflare/i.test(h('server'))) cdn.add('cloudflare');
  if (h('x-amz-cf-id')) cdn.add('cloudfront');
  if (h('x-served-by') && /cache-/i.test(h('x-served-by'))) cdn.add('fastly');
  if (/akamai/i.test(h('server')) || h('x-akamai-transformed')) cdn.add('akamai');
  if (h('x-sucuri-id')) cdn.add('sucuri');

  // Host. Vercel and Netlify are both host and CDN.
  if (h('x-vercel-id') || h('x-vercel-cache')) { host.add('vercel'); cdn.add('vercel'); }
  if (h('x-nf-request-id') || /netlify/i.test(h('server'))) { host.add('netlify'); cdn.add('netlify'); }
  if (h('x-kinsta-cache')) host.add('kinsta');
  if (/wpengine/i.test(h('x-powered-by')) || h('wpe-backend')) host.add('wpengine');
  if (h('x-litespeed-cache') || /litespeed/i.test(h('server'))) host.add('litespeed');
  if (/^cloudflare$/i.test(h('server')) && /\.pages\.dev/i.test(html)) host.add('cloudflare-pages');

  // CMS
  const generator = html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)/i)?.[1] ?? '';
  if (/wordpress/i.test(generator) || /\/wp-content\/|\/wp-includes\//.test(html)) cms.add('wordpress');
  if (/data-wf-page|data-wf-site/i.test(html) || /webflow/i.test(generator)) cms.add('webflow');
  if (/framerusercontent\.com|framer\.com\/m\//i.test(html)) cms.add('framer');
  if (/^ghost/i.test(generator)) cms.add('ghost');
  if (/cdn\.shopify\.com|Shopify\.theme/i.test(html)) cms.add('shopify');
  if (/static\.wixstatic\.com/i.test(html)) cms.add('wix');
  if (/static1\.squarespace\.com|squarespace-cdn/i.test(html)) cms.add('squarespace');
  // The generator only: HubSpot's tracking script sits on sites of every platform.
  if (/hubspot/i.test(generator)) cms.add('hubspot');
  if (/drupal/i.test(generator)) cms.add('drupal');
  if (/seomatic/i.test(generator) || /craftcms|craft cms/i.test(generator)) cms.add('craft');
  // Headless CMSes show through their asset CDNs.
  if (/cdn\.sanity\.io/i.test(html)) cms.add('sanity');
  if (/images\.ctfassets\.net/i.test(html)) cms.add('contentful');

  // Framework
  if (/\/_next\/static\//.test(html)) framework.add('next');
  if (/\/_nuxt\//.test(html)) framework.add('nuxt');
  if (/\/_astro\//.test(html) || /astro/i.test(generator)) framework.add('astro');
  if (/id="___gatsby"/.test(html)) framework.add('gatsby');
  if (/data-sveltekit|__sveltekit/.test(html)) framework.add('sveltekit');
  if (/__remixContext|__remixManifest/.test(html)) framework.add('remix');
  if (/hugo/i.test(generator)) framework.add('hugo');
  if (/eleventy/i.test(generator)) framework.add('eleventy');
  if (/jekyll/i.test(generator)) framework.add('jekyll');
  if (/docusaurus/i.test(generator)) framework.add('docusaurus');

  // SEO plugin (WordPress)
  if (/rank ?math/i.test(html)) seoPlugin.add('rankmath');
  if (/yoast/i.test(html)) seoPlugin.add('yoast');
  if (/all in one seo|aioseo/i.test(html)) seoPlugin.add('aioseo');
  if (/seopress/i.test(html)) seoPlugin.add('seopress');

  return { cms: [...cms], framework: [...framework], host: [...host], cdn: [...cdn], seoPlugin: [...seoPlugin] };
}

const NAMES: Record<string, string> = {
  wordpress: 'WordPress', webflow: 'Webflow', framer: 'Framer', ghost: 'Ghost', shopify: 'Shopify', wix: 'Wix',
  squarespace: 'Squarespace', hubspot: 'HubSpot CMS', drupal: 'Drupal', craft: 'Craft CMS', sanity: 'Sanity',
  contentful: 'Contentful', repo: 'files in the repository',
  next: 'Next.js', nuxt: 'Nuxt', astro: 'Astro', gatsby: 'Gatsby', sveltekit: 'SvelteKit', remix: 'Remix',
  hugo: 'Hugo', eleventy: 'Eleventy', jekyll: 'Jekyll', docusaurus: 'Docusaurus',
  vercel: 'Vercel', netlify: 'Netlify', kinsta: 'Kinsta', wpengine: 'WP Engine', litespeed: 'LiteSpeed',
  'cloudflare-pages': 'Cloudflare Pages', cloudflare: 'Cloudflare', cloudfront: 'CloudFront', fastly: 'Fastly',
  akamai: 'Akamai', sucuri: 'Sucuri', github: 'GitHub',
  rankmath: 'Rank Math', yoast: 'Yoast SEO', aioseo: 'All in One SEO', seopress: 'SEOPress', tsf: 'The SEO Framework',
};

/** The display name for a platform id. */
export function platformName(id: string | null | undefined): string {
  if (!id) return 'not detected';
  return NAMES[id] ?? id;
}
