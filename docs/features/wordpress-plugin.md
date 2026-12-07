# WordPress Plugin

The Orchly AI WordPress plugin (`wordpress-plugin/`, version 4.x, PHP 7.4+, WordPress 5.9+) is the only way Orchly connects to a WordPress site. It lets Orchly publish and update posts, apply SEO and AI-search fixes through whichever SEO plugin owns the head (with one-click undo), manage redirects and robots.txt, and it records AI crawler and AI-referred visits for AI Traffic. Every request in either direction is HMAC-signed with a per-connection key; the key never travels on the wire. Updates come from Orchly, not wordpress.org, and are always installed manually by the site owner.

## Where it lives

| Piece | Path |
|---|---|
| Plugin (ships) | `wordpress-plugin/` (`orchly.php`, `readme.txt`, `src/`, `wordpress-plugin/admin/views/`, `uninstall.php`) |
| Dev harness (never ships) | `wordpress-plugin-dev/` (`docker.sh`, `e2e/`, `mu-plugins/`, phpcs and phpstan config) |
| Orchly-side client | `src/lib/wordpress/` (`client.ts`, `signature.ts`, `connection.ts`, `content.ts`, `changes.ts`, `mapping.ts`, `network.ts`, `package.ts`) |
| Orchly routes | `/api/plugins/wordpress` (key), `/api/plugins/wordpress/handshake`, `/api/plugins/wordpress/stats`, `/api/plugins/wordpress/version`, `/api/plugins/wordpress/download` |
| AI traffic ingest | `/api/ai-traffic/track` (see the AI traffic doc) |
| CI | `.github/workflows/wordpress-plugin.yml` |

Plugin internals (`wordpress-plugin/src/`): `Rest/Controller.php` and `Rest/Auth.php` (REST API `orchly/v2`), `Support/Signature.php`, `Support/Crypto.php`, `Changes/` (change log and handlers `PostContent`, `Publish`, `Redirect`, `RobotsTxt`, `SeoField`), `Seo/` (`Detector`, `Output`, `Overrides`, `Adapters/` for Yoast, Rank Math, AIOSEO, SEOPress, The SEO Framework), `Content/` (posts, media, ACF), `Tracking/` (`Tracker`, `Queue`), `Updates/Updater.php`, `Settings.php`.

## How it works

1. **Key.** A workspace member with edit access generates or rotates a key with `POST /api/plugins/wordpress`. The key is shown once; Orchly stores it sealed in `secrets` (via `sealSecretRow`), linked from the workspace's single WordPress row in `connections` (`provider_category = 'plugin'`, unique per workspace), with `config.keyId` = a 16-hex hash prefix. `DELETE` revokes it.
2. **Handshake.** The admin pastes the key in WordPress. The plugin encrypts it at rest with a secret derived from the LOGGED_IN_KEY and LOGGED_IN_SALT constants (libsodium), then calls `/api/plugins/wordpress/handshake` on save, on "Check again" and daily. Orchly verifies the signature, checks it can reach the site back (`assertPublicUrl`, `safeFetch`), writes what the site reported to `connections.config` (the only writer of that config), and returns the workspace and current AI tracking patterns.
3. **Signing** (`src/lib/wordpress/signature.ts` and `Support/Signature.php` must match; a shared test vector pins them): headers `X-Orchly-Key-Id`, `X-Orchly-Timestamp`, `X-Orchly-Nonce`, `X-Orchly-Signature`. String to sign is timestamp, nonce, method, canonical path and sha256 of the body; signature `v1=` + HMAC-SHA256. Max skew 300s (`SIGNATURE_MAX_SKEW_SECONDS`). Orchly claims each nonce once in Redis (`claimOnce`, fails closed). Custom headers because some Apache setups strip `Authorization`.
4. **Orchly -> WordPress.** `src/lib/wordpress/client.ts` calls `orchly/v2` routes (`/status`, `/content/resolve`, `/content`, `/content/{id}`, `/media`, `/terms`, `/authors`, `/post-types`, `/changes`, `/changes/revert`, `/redirects`). Requests run as the administrator who connected, so WordPress capability checks and kses apply.
5. **Permissions.** The site owner grants scopes in the plugin settings: `create_content`, `publish_content`, `edit_content`, `seo`, `redirects`, `robots_txt`. Routes check them in `Auth::gate`.
6. **Changes and undo.** Every change (SEO field, post content, robots.txt, redirect, publish) is written to the plugin's change log with the value it replaced; `/changes/revert` undoes it. SEO values are output through the active SEO plugin's filters, so only one canonical or meta tag is printed.
7. **Tracking outbox.** Crawler visits are seen server-side, AI referrals by a small script in the page. Candidates are queued locally (`Tracking/Queue.php`, batches of 200, kept at most two days, dropped on disconnect) and flushed to `/api/ai-traffic/track` after the response or by WP-Cron.
8. **Stats.** The Orchly screen inside WordPress reads `/api/plugins/wordpress/stats` (signed, workspace from the key), which reads the same Tinybird pipes as the AI Traffic page.
9. **Updates.** `Update URI: https://orchly.ai/wordpress` stops wordpress.org lookups. The updater asks `/api/plugins/wordpress/version` (public) and downloads from `/api/plugins/wordpress/download` (public ZIP built from `wordpress-plugin/` at build time by `scripts/codegen/wordpress-plugin.mjs` and served by `src/lib/wordpress/package.ts`; with `npm run dev` running, `npm run generate` picks up plugin edits), refusing the package unless its SHA-256 matches.

## Data

- Orchly: `connections` (WordPress row, `config`: site URL, capabilities, plugin version, `keyId`), `secrets` (the sealed key), `cms_publish_logs`, `cms_mappings`.
- WordPress: plugin options (encrypted key, permissions), the change log table, the tracking outbox table.

## Background jobs

- None in Orchly. On the site: a daily handshake and a WP-Cron outbox flush.

## Testing

- `bash wordpress-plugin-dev/docker.sh up` starts WordPress + MariaDB with SEO plugins installed (inactive), and the plugin bind-mounted. `docker.sh wp ...` runs WP-CLI; `docker.sh down` removes it. Never run `wp plugin delete orchly` against it (it deletes the source checkout).
- `npm run test:wordpress` runs the E2E suite (`wordpress-plugin-dev/e2e/`, against `mock-orchly.ts`): auth, security, permissions, content, Gutenberg, ACF, changes, SEO output per adapter, redirects and robots, tracking queue, admin updates, uninstall.
- CI (`wordpress-plugin.yml`, only when plugin paths change): PHP syntax on 7.4 to 8.4, `composer lint` (WPCS) and `composer analyse` (PHPStan), and E2E on WordPress 6 with PHP 8.2 and 7.4.
- `src/lib/wordpress/__tests__/` covers the TypeScript side (signature vector included).

## Things to check

- Connection state: `select is_active, config->>'status', config->>'pluginVersion', config->>'apiVersion', config->>'seoPlugin' from connections where provider = 'wordpress';` Healthy: `connected` and `apiVersion` 2 (`ORCHLY_API_VERSION`).
- Version advertised: `GET /api/plugins/wordpress/version` returns `version` and `sha256`; compare with the ORCHLY_VERSION constant in `wordpress-plugin/orchly.php`.
- After a deploy, download the ZIP and check its SHA-256 equals the advertised one.

## Gotchas and decisions

- **Never enable WordPress auto-updates for this plugin.** Site owners click Update themselves. Do not add an auto_update_plugin filter.
- `next.config.js` traces `wordpress-plugin/**` into the version and download routes; if file tracing misses a file the ZIP changes and every site refuses the update on checksum mismatch.
- The ZIP contains nothing workspace-specific; the key is pasted in WordPress.
- Site URLs the plugin reports are only fetched through `safeFetch` (private networks blocked; Docker dev hosts allowed by `src/lib/wordpress/network.ts`).
- Salt rotation by security plugins makes the stored key unreadable; the admin screen asks for it again.

## Key files

- `wordpress-plugin/orchly.php`, `wordpress-plugin/src/Rest/Auth.php`, `wordpress-plugin/src/Support/Signature.php`, `wordpress-plugin/src/Updates/Updater.php`
- `src/lib/wordpress/signature.ts`, `src/lib/wordpress/connection.ts`, `src/lib/wordpress/client.ts`, `src/lib/wordpress/package.ts`
- `src/app/api/plugins/wordpress/handshake/route.ts`, `wordpress-plugin-dev/docker.sh`
