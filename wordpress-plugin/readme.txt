=== Orchly AI ===
Contributors: orchly
Tags: seo, ai search, publishing, analytics, redirects
Requires at least: 5.9
Tested up to: 6.9
Requires PHP: 7.4
Stable tag: 4.0.3
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Connect WordPress to Orchly: publish content, apply SEO and AI search fixes with undo, and track AI crawler and AI assistant traffic.

== Description ==

Orchly connects your WordPress site to your Orchly workspace.

* **Publish and update.** Articles written in Orchly arrive as drafts (or published, if you allow it), for posts, pages and custom post types, with categories, tags, featured image, Advanced Custom Fields, and images imported into your media library. Refreshes update the existing page in place.
* **Apply fixes.** Site Health fixes for titles, meta descriptions, canonical URLs, robots directives, structured data, robots.txt and redirects. Values go through Yoast SEO, Rank Math, All in One SEO, SEOPress or The SEO Framework when one is active, so a page never ends up with duplicate tags.
* **Undo anything.** Every change records the value it replaced. Undo it from Orchly or from Orchly > Changes in WordPress.
* **You decide what Orchly may do.** Switch off creating, publishing, editing, SEO changes, redirects or robots.txt changes, and the site refuses them whatever is approved in Orchly.
* **AI traffic.** Counts visits from AI crawlers (GPTBot, ClaudeBot, PerplexityBot and others) and visits from people who clicked through from ChatGPT, Perplexity, Claude, Gemini and Copilot, including on cached pages.

= Security =

* Every request between Orchly and WordPress is signed with HMAC-SHA256 and a single-use nonce, within a five-minute window. The connection key itself never travels over the network.
* The key is stored encrypted with your site's security keys, so a database backup does not expose it.
* Requests run as the administrator who connected Orchly, so WordPress's own capability checks apply.
* Updates are verified against a SHA-256 checksum Orchly publishes before they are installed.

= Privacy =

Only visits from AI crawlers and from AI assistants are recorded. They are queued on your site for at most two days while they are sent to Orchly, and removed immediately if you disconnect. No cookies are set.

== Installation ==

1. In Orchly, open Settings > Integrations > WordPress and generate a connection key.
2. Download the plugin from the same screen and upload it in WordPress under Plugins > Add New > Upload Plugin.
3. Activate it, open Orchly in the WordPress menu, paste the key and click Connect.

== Frequently Asked Questions ==

= What does Orchly change on my site? =

Only what you approve in Orchly, and only what you allow under Orchly > Settings. Everything is listed under Orchly > Changes, with the previous value and an Undo button.

= Which WordPress user does Orchly act as? =

The administrator who connected it. Content Orchly creates is attributed to that user unless you choose an author.

= My SEO plugin is not supported. What happens? =

Orchly detects SEO plugins it cannot write through (for example Squirrly SEO, SmartCrawl, Slim SEO or SureRank) and turns SEO changes off while one is active, so your pages never get duplicate tags. Publishing, redirects and tracking keep working.

= How long is the change history kept? =

One year. Older entries leave the history and can no longer be undone; the changes themselves stay on your site.

= What happens if I deactivate the plugin? =

SEO values set by Orchly stop showing and redirects stop working until you activate it again. Nothing is deleted until you delete the plugin.

== Changelog ==

= 4.0.3 =
* Content published and Content updated are separate cards, counted exactly from this site's change log, so they show even when Orchly is unreachable.

= 4.0.2 =
* The Overview opens instantly and loads fresh AI traffic and publishing numbers, instead of showing a copy up to ten minutes old. If Orchly does not respond, the last numbers stay on screen, marked with when they are from.
* AI traffic now looks like Orchly's AI Traffic page: an All platforms card, a card for each AI platform (ChatGPT, Claude, Perplexity, Gemini and more) plus Others, each with bot and human visits, and a daily bot and human chart.
* Content published has its own section, with updates to existing content, and short info tooltips explain each number.

= 4.0.1 =
* Renamed to Orchly AI.
* Images imported with published content are linked to their media library items, so the block editor treats them as library images.
* AI traffic and publishing numbers refresh within two minutes.
* The active tab and the change filters match the Orchly app.
* Empty lists no longer sit in a bordered box.
* The overview counts updates to existing content next to new posts published from Orchly.
* The change history keeps one year, with no setting to manage.

= 4.0.0 =
* Rebuilt from scratch.
* One connection key, no workspace ID to find.
* Signed requests in both directions, and the key encrypted at rest.
* Permissions: choose what Orchly may create, publish, edit, and fix.
* SEO values write through your SEO plugin instead of adding duplicate tags; unsupported SEO plugins are detected.
* robots.txt, exact and prefix redirects with hit counts, and undo for every change.
* Publishing to any public post type, with Advanced Custom Fields, image import and safe retries.
* AI traffic tracking that works on cached pages, queued and sent in batches.
* Change history retention.
* Updates delivered from Orchly and verified by checksum.
