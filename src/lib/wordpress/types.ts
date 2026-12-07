/**
 * The contract between Orchly and the Orchly WordPress plugin (4.x, REST namespace `orchly/v2`).
 *
 * The PHP side is `wordpress-plugin/src/Rest/Controller.php` and the classes it calls. Change one side,
 * change the other, and bump `ORCHLY_API_VERSION` in `wordpress-plugin/orchly.php` when a change is not
 * backwards compatible. Every request in both directions is signed: see `signature.ts`.
 */

type SeoField =
  | 'title'
  | 'description'
  | 'canonical'
  | 'robots'
  | 'og_title'
  | 'og_description'
  | 'og_image'
  | 'schema';

/**
 * `unsupported` is an active SEO plugin Orchly cannot write through (Squirrly, SmartCrawl, Slim SEO,
 * SureRank, SEO Simple Pack, All in One SEO Pack 3). While one is active the plugin reports no `seo.*`
 * capability, so a page can never end up with duplicate tags.
 */
type SeoPluginId = 'yoast' | 'rankmath' | 'aioseo' | 'seopress' | 'tsf' | 'core' | 'unsupported';

interface SeoPlugin {
  id: SeoPluginId;
  name: string;
  version: string;
  /** In `seo_plugins` only. */
  supported?: boolean;
}

/** What a site owner can allow or refuse in the plugin's settings. Refused ones drop their capabilities. */
export type PluginPermission = 'create_content' | 'publish_content' | 'edit_content' | 'seo' | 'redirects' | 'robots_txt';

/**
 * What the plugin can do on this site: what the site can take, narrowed by the owner's permissions.
 * Orchly only offers what is listed.
 */
export type Capability =
  | 'content.read'
  | 'content.create'
  | 'content.update'
  /** Publish, schedule or make private. Without it the site accepts drafts only. */
  | 'content.publish'
  /** Advanced Custom Fields through `acf` on content writes. */
  | 'content.acf'
  | 'media.upload'
  | 'taxonomies'
  | 'redirects'
  | 'revert'
  | 'seo.title'
  | 'seo.description'
  | 'seo.canonical'
  | 'seo.robots'
  | 'seo.og'
  | 'seo.schema'
  | 'robots_txt';

export interface PostType {
  name: string;
  label: string;
  hierarchical: boolean;
  supports: string[];
  taxonomies: { name: string; label: string; hierarchical: boolean }[];
}

/** `GET /status`, and the body of every handshake. */
export interface PluginStatus {
  plugin_version: string;
  api_version: number;
  site_url: string;
  rest_url: string;
  admin_url: string;
  wp_version: string;
  php_version: string;
  multisite: boolean;
  locale: string;
  timezone: string;
  pretty_permalinks: boolean;
  blog_public: boolean;
  seo_plugin: SeoPlugin;
  seo_plugins: SeoPlugin[];
  cache_plugin: string | null;
  robots_txt: { available: boolean; physical_file: boolean; overridden: boolean };
  redirect_count: number;
  tracking: { bots: boolean; referrals: boolean };
  seo_output: boolean;
  permissions: Record<PluginPermission, boolean>;
  /** Days the site keeps its change log. 0 keeps it forever. */
  retention_days: number;
  /** Advanced Custom Fields version when active. */
  acf: string | null;
  post_types: PostType[];
  capabilities: Capability[];
  user: { id: number; name: string } | null;
}

export type ContentStatus = 'draft' | 'publish' | 'pending' | 'private' | 'future';

export interface WordPressContent {
  id: number;
  type: string;
  status: ContentStatus | string;
  title: string;
  slug: string;
  url: string;
  edit_url: string | null;
  date: string | null;
  modified: string | null;
  author: { id: number; name: string } | null;
  parent: number;
  excerpt: string;
  featured_image: { id: number; url: string } | null;
  terms: Record<string, { id: number; name: string; slug: string }[]>;
  seo: { plugin: SeoPlugin; overrides: Partial<Record<SeoField, unknown>> };
  source_id: string | null;
  /** Only with `include=content`. */
  content?: string;
  /** Create only: a post for this `source_id` already existed and was returned unchanged. */
  existing?: boolean;
  /** Non-fatal problems: an image that could not be imported, a term that could not be created. */
  warnings?: string[];
}

/** Fields for `POST /content` and `POST /content/{id}`. Updates change only the keys sent. */
export interface ContentInput {
  type?: string;
  title?: string;
  /** HTML. Gutenberg block markup is kept as is. */
  content?: string;
  excerpt?: string;
  slug?: string;
  status?: ContentStatus;
  /** ISO 8601. */
  date?: string | null;
  author?: number;
  parent?: number;
  categories?: (number | string)[];
  tags?: (number | string)[];
  terms?: Record<string, (number | string)[]>;
  featured_image?: { url: string; alt?: string } | { id: number } | null;
  seo?: Partial<Record<SeoField, unknown>>;
  meta?: Record<string, unknown>;
  /** Advanced Custom Fields by field name or key. Needs the `content.acf` capability. */
  acf?: Record<string, unknown>;
  /** Copy external images into the media library. Default true. */
  sideload_images?: boolean;
  /** Orchly's id for the source document. A retried create returns the same post. */
  source_id?: string;
}

type RedirectStatus = 301 | 302 | 307 | 308 | 410;

export type WordPressChange =
  | { field: SeoField; target: { post_id?: number; url?: string }; value: unknown }
  | { field: 'content'; target: { post_id?: number; url?: string }; value: string }
  | { field: 'robots_txt'; value: string | null }
  /**
   * `key` is a path or URL on the site. Ending it in `*` makes a prefix rule (`/old-blog/*`) that also
   * matches everything under the path; a `to` ending in `*` then receives the rest of the path.
   */
  | { field: 'redirect'; key: string; value: { to: string; status?: RedirectStatus } | null };

export interface ChangeResult {
  ok: boolean;
  change_id?: number | null;
  field?: string;
  target?: { post_id?: number; url?: string; title?: string; site?: boolean; key?: string };
  before?: unknown;
  after?: unknown;
  via?: SeoPluginId | 'orchly';
  dry_run?: boolean;
  error?: { code: string; message: string };
}

export interface RevertResult {
  ok: boolean;
  id: number;
  error?: { code: string; message: string };
}

/**
 * What Orchly stores in `connections.config` for a WordPress plugin connection.
 *
 * Everything except `status` is copied from the latest handshake, so it describes the site as the
 * plugin last saw it rather than as someone typed it in.
 */
export interface WordPressConnectionConfig {
  status?: 'pending' | 'connected' | 'disconnected';
  /** Public id of the current key (`signature.keyId`). Written when the key is generated, never by the handshake. */
  keyId?: string;
  permissions?: Partial<Record<PluginPermission, boolean>>;
  acf?: string | null;
  siteUrl?: string;
  restUrl?: string;
  adminUrl?: string;
  pluginVersion?: string;
  apiVersion?: number;
  wpVersion?: string;
  phpVersion?: string;
  seoPlugin?: SeoPlugin;
  seoPlugins?: SeoPlugin[];
  cachePlugin?: string | null;
  capabilities?: Capability[];
  postTypes?: PostType[];
  robotsTxt?: PluginStatus['robots_txt'];
  redirectCount?: number;
  tracking?: PluginStatus['tracking'];
  seoOutput?: boolean;
  blogPublic?: boolean;
  connectedAt?: string;
  lastSeenAt?: string;
  reachable?: boolean | null;
  reachError?: string | null;
}

/** The plugin as shipped (`plugin-meta.generated.ts`, built from `wordpress-plugin/`). */
export interface PluginMeta {
  version: string;
  requires: string;
  requiresPhp: string;
  tested: string;
  lastUpdated: string;
  descriptionHtml: string;
  changelogHtml: string;
  /** SHA-256 of the exact ZIP the download route serves; the plugin refuses any other bytes. */
  sha256: string;
}
