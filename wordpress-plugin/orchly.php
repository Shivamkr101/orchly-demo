<?php
/**
 * Plugin Name:       Orchly AI
 * Plugin URI:        https://orchly.ai
 * Description:       Publish content from Orchly, apply SEO and AI search fixes with one-click undo, and track AI crawler and AI assistant traffic.
 * Version:           4.0.3
 * Requires at least: 5.9
 * Requires PHP:      7.4
 * Author:            Orchly
 * Author URI:        https://orchly.ai
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       orchly
 * Domain Path:       /languages
 * Update URI:        https://orchly.ai/wordpress
 *
 * @package Orchly
 */

defined( 'ABSPATH' ) || exit;

define( 'ORCHLY_VERSION', '4.0.3' );
define( 'ORCHLY_API_VERSION', 2 );
define( 'ORCHLY_FILE', __FILE__ );
define( 'ORCHLY_DIR', plugin_dir_path( __FILE__ ) );
define( 'ORCHLY_URL', plugin_dir_url( __FILE__ ) );

// Overridable in wp-config.php for staging or local development.
if ( ! defined( 'ORCHLY_API_URL' ) ) {
	define( 'ORCHLY_API_URL', 'https://app.orchly.ai' );
}

/*
 * WordPress checks "Requires PHP" when a plugin is installed or activated from the admin, not when its
 * files are replaced over FTP or by a host. Everything under src/ needs PHP 7.4, so this file sticks to
 * syntax older PHP can parse and stops here rather than taking the site down.
 */
if ( version_compare( PHP_VERSION, '7.4', '<' ) ) {
	add_action(
		'admin_notices',
		function () {
			echo '<div class="notice notice-error"><p>' . esc_html__( 'Orchly needs PHP 7.4 or newer. Ask your host to upgrade PHP; the plugin is paused until then.', 'orchly' ) . '</p></div>';
		}
	);
	return;
}

require_once ORCHLY_DIR . 'src/Autoloader.php';
Orchly\Autoloader::register( ORCHLY_DIR . 'src/' );

register_activation_hook( __FILE__, array( 'Orchly\Installer', 'activate' ) );
register_deactivation_hook( __FILE__, array( 'Orchly\Installer', 'deactivate' ) );

add_action( 'plugins_loaded', array( 'Orchly\Plugin', 'boot' ) );
