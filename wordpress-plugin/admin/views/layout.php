<?php
/**
 * Page frame: header, tabs, notice, then the active tab.
 *
 * @package Orchly
 * @var string                                     $tab    Active tab.
 * @var array{type: string, message: string}|null $notice Flash notice.
 */

use Orchly\Admin\Admin;
use Orchly\Api\Client;
use Orchly\Settings;

defined( 'ABSPATH' ) || exit;

$orchly_connection = Settings::connection();
$orchly_has_key    = Settings::has_key();
$orchly_fatal      = in_array( $orchly_connection['error_code'], Settings::FATAL_ERRORS, true ) || Settings::key_unreadable();

if ( Settings::is_connected() && '' === $orchly_connection['error_code'] && Settings::site_matches() && ! $orchly_fatal ) {
	$orchly_status = array( 'green', __( 'Connected', 'orchly' ) );
} elseif ( $orchly_has_key && ( $orchly_fatal || ! Settings::site_matches() ) ) {
	$orchly_status = array( 'rose', __( 'Needs attention', 'orchly' ) );
} elseif ( $orchly_has_key && '' !== $orchly_connection['workspace_id'] ) {
	$orchly_status = array( 'amber', __( 'Needs attention', 'orchly' ) );
} else {
	$orchly_status = array( 'slate', __( 'Not connected', 'orchly' ) );
}

$orchly_tabs = array(
	'overview'  => __( 'Overview', 'orchly' ),
	'changes'   => __( 'Changes', 'orchly' ),
	'redirects' => __( 'Redirects', 'orchly' ),
	'settings'  => __( 'Settings', 'orchly' ),
);
?>
<div class="wrap orchly-wrap">
	<h1 class="screen-reader-text"><?php esc_html_e( 'Orchly AI', 'orchly' ); ?></h1>
	<hr class="wp-header-end">

	<div class="orchly-app">
		<header class="o-header">
			<div class="o-brand">
				<img class="o-logo" src="<?php echo esc_url( ORCHLY_URL . 'assets/img/orchly-icon.svg' ); ?>" alt="" width="32" height="32">
				<div>
					<div class="o-title"><?php esc_html_e( 'Orchly AI', 'orchly' ); ?></div>
					<div class="o-subtitle"><?php echo esc_html( (string) wp_parse_url( home_url( '/' ), PHP_URL_HOST ) ); ?></div>
				</div>
			</div>
			<div class="o-header__actions">
				<span class="o-chip o-chip--<?php echo esc_attr( $orchly_status[0] ); ?>">
					<span class="o-dot"></span><?php echo esc_html( $orchly_status[1] ); ?>
				</span>
				<a class="o-btn o-btn--outline o-btn--sm" href="<?php echo esc_url( Client::app_url() ); ?>" target="_blank" rel="noopener">
					<?php esc_html_e( 'Open Orchly', 'orchly' ); ?>
					<svg class="o-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"/></svg>
				</a>
			</div>
		</header>

		<nav class="o-tabs" aria-label="<?php esc_attr_e( 'Orchly sections', 'orchly' ); ?>">
			<?php foreach ( $orchly_tabs as $orchly_slug => $orchly_label ) : ?>
				<a class="o-tab<?php echo $orchly_slug === $tab ? ' is-active' : ''; ?>" href="<?php echo esc_url( Admin::url( $orchly_slug ) ); ?>"<?php echo $orchly_slug === $tab ? ' aria-current="page"' : ''; ?>>
					<?php echo esc_html( $orchly_label ); ?>
				</a>
			<?php endforeach; ?>
		</nav>

		<main class="o-body">
			<?php if ( $notice ) : ?>
				<div class="o-callout o-callout--<?php echo 'success' === $notice['type'] ? 'green' : 'rose'; ?>" role="status">
					<?php echo esc_html( $notice['message'] ); ?>
				</div>
			<?php endif; ?>

			<?php require ORCHLY_DIR . 'admin/views/' . $tab . '.php'; ?>
		</main>
	</div>
</div>
