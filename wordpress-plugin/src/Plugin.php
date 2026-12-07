<?php
/**
 * Wires the plugin together and owns its extension points.
 *
 * Code that builds on Orchly (an add-on, a site's mu-plugin) uses these:
 *
 * - `orchly_loaded` (action): every part is registered.
 * - `orchly_change_handlers` (filter): the `Changes\Handler` list. Add one to teach the plugin a new kind
 *   of change; it inherits the change log, dry runs, request ids, permissions and undo.
 * - `orchly_seo_adapters` (filter): the `Seo\Adapter` list of SEO plugins values are written through.
 * - `orchly_capabilities` (filter): what the handshake tells Orchly this site can do.
 * - `orchly_permissions` (filter): force a permission on or off whatever the settings screen says.
 * - `orchly_rest_routes` (action): register routes in the Orchly namespace behind Orchly's authentication.
 * - `orchly_change_applied`, `orchly_change_reverted`, `orchly_content_saved` (actions).
 * - `orchly_tracking_event` (filter): a visit before it is queued. Return null to drop it.
 * - `orchly_change_retention_days` (filter): days the change log keeps rows. 0 keeps them forever.
 *
 * @package Orchly
 */

namespace Orchly;

use Orchly\Changes\Handler;
use Orchly\Changes\Handlers;
use Orchly\Changes\Registry;

defined( 'ABSPATH' ) || exit;

/**
 * Plugin bootstrap.
 */
final class Plugin {

	/**
	 * Change handlers, built on first use.
	 *
	 * @var Registry|null
	 */
	private static $changes = null;

	/**
	 * Start every part of the plugin. Runs on `plugins_loaded`, so SEO plugins are detectable.
	 */
	public static function boot(): void {
		Installer::init();
		Installer::maybe_upgrade();

		add_action( 'init', array( __CLASS__, 'load_textdomain' ) );

		Rest\Controller::init();
		Seo\Output::init();
		Redirects\Redirects::init();
		Robots\RobotsTxt::init();
		Tracking\Queue::init();
		Tracking\Tracker::init();
		Api\Client::init();
		Updates\Updater::init();
		if ( is_admin() ) {
			Admin\Admin::init();
		}

		do_action( 'orchly_loaded' );
	}

	/**
	 * Translations. Loaded on `init`: WordPress 6.7 warns when a text domain loads earlier.
	 */
	public static function load_textdomain(): void {
		load_plugin_textdomain( 'orchly', false, dirname( plugin_basename( ORCHLY_FILE ) ) . '/languages' );
	}

	/**
	 * The handlers that apply and undo each kind of change.
	 */
	public static function changes(): Registry {
		if ( null === self::$changes ) {
			$registry = new Registry();
			$handlers = apply_filters(
				'orchly_change_handlers',
				array(
					new Handlers\SeoField(),
					new Handlers\PostContent(),
					new Handlers\RobotsTxt(),
					new Handlers\Redirect(),
					new Handlers\Publish(),
				)
			);
			foreach ( is_array( $handlers ) ? $handlers : array() as $handler ) {
				if ( $handler instanceof Handler ) {
					$registry->add( $handler );
				}
			}
			self::$changes = $registry;
		}
		return self::$changes;
	}
}
