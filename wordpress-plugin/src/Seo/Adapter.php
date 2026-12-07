<?php
/**
 * An SEO plugin Orchly writes head values through.
 *
 * Writing through the plugin that owns the head is what keeps a page to exactly one tag per field. To
 * support another SEO plugin, implement this and add an instance through the `orchly_seo_adapters`
 * filter. Output supplies the values (Output::current()) and shared callbacks; an adapter only knows the
 * plugin's own filter names and shapes.
 *
 * @package Orchly
 */

namespace Orchly\Seo;

defined( 'ABSPATH' ) || exit;

/**
 * SEO plugin adapter contract.
 */
interface Adapter {

	/**
	 * Stable id reported to Orchly, e.g. `yoast`.
	 */
	public function id(): string;

	/**
	 * Name people recognise.
	 */
	public function name(): string;

	/**
	 * Installed version when the plugin is active on this request, otherwise null.
	 */
	public function version(): ?string;

	/**
	 * Hook the plugin's output filters so Orchly's values flow through them. Called only when active.
	 */
	public function register(): void;
}
