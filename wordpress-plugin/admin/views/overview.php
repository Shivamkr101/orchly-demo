<?php
/**
 * Overview: connect, or see the connection, AI traffic, what Orchly may do, and recent changes.
 *
 * @package Orchly
 */

use Orchly\Admin\Admin;
use Orchly\Api\Client;
use Orchly\Changes\ChangeLog;
use Orchly\Robots\RobotsTxt;
use Orchly\Seo\Detector;
use Orchly\Settings;

defined( 'ABSPATH' ) || exit;

$orchly_connection = Settings::connection();
$orchly_prefs      = Settings::prefs();

// ── Not connected: one job on this screen, and it is the key.
if ( '' === $orchly_connection['workspace_id'] || ! Settings::has_key() || Settings::key_unreadable() ) :
	$orchly_return_tab = 'overview';
	$orchly_button     = __( 'Connect', 'orchly' );
	$orchly_error      = Settings::key_unreadable()
		? __( "WordPress's security keys changed, so the saved connection key can no longer be read. Paste the key again to reconnect.", 'orchly' )
		: $orchly_connection['error'];
	?>
	<section class="o-empty">
		<div class="o-empty__art">
			<div class="o-empty__grid"></div>
			<div class="o-empty__tile">
				<img src="<?php echo esc_url( ORCHLY_URL . 'assets/img/orchly-icon.svg' ); ?>" alt="" width="30" height="30">
			</div>
		</div>
		<h2 class="o-empty__title"><?php esc_html_e( 'Connect this site to Orchly', 'orchly' ); ?></h2>
		<p class="o-empty__text"><?php esc_html_e( 'Publish content, apply SEO fixes with undo, and track AI traffic.', 'orchly' ); ?></p>

		<?php if ( '' !== $orchly_error ) : ?>
			<div class="o-callout o-callout--rose o-empty__callout"><?php echo esc_html( $orchly_error ); ?></div>
		<?php endif; ?>

		<div class="o-empty__form"><?php include ORCHLY_DIR . 'admin/views/connect-form.php'; ?></div>

		<ol class="o-steps">
			<li><?php esc_html_e( 'In Orchly, open Settings, then Integrations, then WordPress.', 'orchly' ); ?></li>
			<li><?php esc_html_e( 'Click Generate key and copy it.', 'orchly' ); ?></li>
			<li><?php esc_html_e( 'Paste it above and click Connect.', 'orchly' ); ?></li>
		</ol>
	</section>
	<?php
	return;
endif;

$orchly_snapshot    = Client::last_stats();
$orchly_seo         = Detector::primary();
$orchly_cache       = Client::detect_cache();
$orchly_recent      = ChangeLog::query( array( 'per_page' => 5 ) );
$orchly_matches     = Settings::site_matches();
$orchly_cache_names = array(
	'wp-rocket'        => 'WP Rocket',
	'litespeed-cache'  => 'LiteSpeed Cache',
	'w3-total-cache'   => 'W3 Total Cache',
	'wp-super-cache'   => 'WP Super Cache',
	'wp-fastest-cache' => 'WP Fastest Cache',
	'sg-optimizer'     => 'SiteGround Optimizer',
	'breeze'           => 'Breeze',
	'wp-engine'        => 'WP Engine page cache',
	'kinsta'           => 'Kinsta page cache',
	'unknown'          => __( 'A page cache', 'orchly' ),
);
?>

<div class="o-summary">
	<div class="o-summary__main">
		<span class="o-dot o-dot--<?php echo '' === $orchly_connection['error_code'] && $orchly_matches ? 'green' : 'amber'; ?>"></span>
		<div>
			<div class="o-summary__title">
				<?php
				/* translators: %s: Orchly workspace name. */
				printf( esc_html__( 'Connected to %s', 'orchly' ), '<strong>' . esc_html( '' !== $orchly_connection['workspace_name'] ? $orchly_connection['workspace_name'] : __( 'your workspace', 'orchly' ) ) . '</strong>' );
				?>
			</div>
			<div class="o-summary__meta">
				<?php
				/* translators: %s: time since last check, like "5 minutes ago". */
				printf( esc_html__( 'Last checked %s', 'orchly' ), esc_html( Admin::ago( $orchly_connection['checked_at'] ) ) );
				?>
			</div>
		</div>
	</div>
	<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
		<input type="hidden" name="action" value="orchly_recheck">
		<input type="hidden" name="return_tab" value="overview">
		<?php wp_nonce_field( 'orchly_recheck' ); ?>
		<button type="submit" class="o-btn o-btn--outline o-btn--sm"><?php esc_html_e( 'Check again', 'orchly' ); ?></button>
	</form>
</div>

<?php if ( ! $orchly_matches ) : ?>
	<div class="o-callout o-callout--rose">
		<?php
		/* translators: %s: the site address the key was connected on. */
		printf( esc_html__( 'This key was connected on %s, not this address. If this is a staging copy, generate a separate key for it in Orchly.', 'orchly' ), '<strong>' . esc_html( $orchly_connection['site'] ) . '</strong>' );
		?>
	</div>
<?php endif; ?>

<?php if ( '' !== $orchly_connection['error'] ) : ?>
	<div class="o-callout o-callout--<?php echo in_array( $orchly_connection['error_code'], Settings::FATAL_ERRORS, true ) ? 'rose' : 'amber'; ?>">
		<?php echo esc_html( $orchly_connection['error'] ); ?>
		<?php if ( in_array( $orchly_connection['error_code'], Settings::FATAL_ERRORS, true ) ) : ?>
			<a href="<?php echo esc_url( Admin::url( 'settings' ) ); ?>"><?php esc_html_e( 'Replace the key', 'orchly' ); ?></a>
		<?php endif; ?>
	</div>
<?php endif; ?>

<?php if ( false === $orchly_connection['reachable'] ) : ?>
	<div class="o-callout o-callout--amber">
		<strong><?php esc_html_e( 'Orchly cannot reach this site.', 'orchly' ); ?></strong>
		<?php echo esc_html( $orchly_connection['reach_error'] ); ?>
		<?php esc_html_e( 'Publishing and fixes will fail until it can. A security plugin or firewall blocking /wp-json/ is the usual cause.', 'orchly' ); ?>
	</div>
<?php endif; ?>

<?php if ( 'unsupported' === $orchly_seo['id'] ) : ?>
	<div class="o-callout o-callout--amber">
		<?php echo esc_html( (string) Admin::seo_blocked_reason() ); ?>
		<?php esc_html_e( 'Yoast SEO, Rank Math, All in One SEO, SEOPress and The SEO Framework are supported.', 'orchly' ); ?>
	</div>
<?php endif; ?>

<?php if ( $orchly_cache && $orchly_prefs['track_bots'] ) : ?>
	<div class="o-callout o-callout--slate">
		<?php
		/* translators: %s: page cache name. */
		printf( esc_html__( '%s serves cached pages without running WordPress, so AI crawler visits to cached pages are not counted. Visits from AI assistants still are.', 'orchly' ), esc_html( isset( $orchly_cache_names[ $orchly_cache ] ) ? $orchly_cache_names[ $orchly_cache ] : $orchly_cache ) );
		?>
	</div>
<?php endif; ?>

<?php
/*
 * Both sections are drawn by admin.js: first from the last answer Orchly gave, embedded below (so the
 * page never waits on Orchly while it builds), then from a live request through Admin::on_stats.
 */
$orchly_content_cards = array(
	'published' => array( __( 'Content published', 'orchly' ), __( 'New posts and pages Orchly added to this site in the last 30 days.', 'orchly' ) ),
	'updated'   => array( __( 'Content updated', 'orchly' ), __( 'Existing posts and pages Orchly updated on this site in the last 30 days.', 'orchly' ) ),
);
// Counted from this site's change log, which records every create and update exactly.
$orchly_snapshot['content'] = ChangeLog::publish_counts( 30 );
?>
<section class="o-section" data-orchly-stats>
	<div class="o-section__head">
		<div>
			<h2 class="o-h2"><?php esc_html_e( 'AI traffic', 'orchly' ); ?></h2>
			<p class="o-hint"><?php esc_html_e( 'Last 30 days, compared with the 30 days before.', 'orchly' ); ?></p>
		</div>
		<a class="o-link" data-orchly-stats-link href="#" target="_blank" rel="noopener" hidden><?php esc_html_e( 'View in Orchly', 'orchly' ); ?></a>
	</div>

	<div class="o-platforms" data-orchly-platforms></div>

	<div class="o-chart" data-orchly-chart hidden>
		<div class="o-chart__legend">
			<span class="o-chart__key"><span class="o-chart__swatch o-chart__swatch--bot"></span><?php esc_html_e( 'Bot', 'orchly' ); ?></span>
			<span class="o-chart__key"><span class="o-chart__swatch o-chart__swatch--human"></span><?php esc_html_e( 'Human', 'orchly' ); ?></span>
		</div>
		<div class="o-chart__canvas" data-orchly-chart-canvas></div>
	</div>

	<p class="o-muted o-stats__note" data-orchly-stats-note hidden></p>
</section>

<section class="o-section">
	<div class="o-section__head">
		<div>
			<h2 class="o-h2"><?php esc_html_e( 'Content', 'orchly' ); ?></h2>
			<p class="o-hint"><?php esc_html_e( 'Last 30 days.', 'orchly' ); ?></p>
		</div>
	</div>
	<div class="o-stats">
		<?php foreach ( $orchly_content_cards as $orchly_name => $orchly_card ) : ?>
			<div class="o-stat" data-stat="<?php echo esc_attr( $orchly_name ); ?>">
				<div class="o-stat__label">
					<?php echo esc_html( $orchly_card[0] ); ?>
					<span class="o-info" tabindex="0" role="img" aria-label="<?php echo esc_attr( $orchly_card[1] ); ?>" data-tip="<?php echo esc_attr( $orchly_card[1] ); ?>"><svg class="o-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg></span>
				</div>
				<div class="o-stat__value"><span data-value><?php echo esc_html( number_format_i18n( $orchly_snapshot['content'][ $orchly_name ] ) ); ?></span></div>
			</div>
		<?php endforeach; ?>
	</div>
</section>

<script type="application/json" id="orchly-stats-initial"><?php echo wp_json_encode( $orchly_snapshot, JSON_HEX_TAG | JSON_HEX_AMP ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- JSON encoded with JSON_HEX_TAG. ?></script>

<section class="o-section">
	<div class="o-section__head">
		<div>
			<h2 class="o-h2"><?php esc_html_e( 'What Orchly can do here', 'orchly' ); ?></h2>
			<p class="o-hint"><?php esc_html_e( 'What this site can take, narrowed by what you allow under Settings.', 'orchly' ); ?></p>
		</div>
		<a class="o-link" href="<?php echo esc_url( Admin::url( 'settings' ) ); ?>"><?php esc_html_e( 'Change', 'orchly' ); ?></a>
	</div>
	<?php
	$orchly_off         = __( 'Turned off in Settings', 'orchly' );
	$orchly_seo_blocked = Admin::seo_blocked_reason();
	$orchly_robots      = RobotsTxt::available();
	$orchly_caps        = array(
		array( Settings::allows( 'create_content' ), __( 'Create posts, pages and custom post types', 'orchly' ) ),
		array(
			Settings::allows( 'publish_content' ),
			Settings::allows( 'publish_content' ) ? __( 'Publish them live', 'orchly' ) : __( 'Publish live: off, so Orchly saves drafts for you to review', 'orchly' ),
		),
		array( Settings::allows( 'edit_content' ), __( 'Update existing posts and pages', 'orchly' ) ),
		array(
			null === $orchly_seo_blocked,
			null === $orchly_seo_blocked
				/* translators: %s: SEO plugin name, or WordPress. */
				? sprintf( __( 'Set titles, descriptions, canonical URLs, robots and schema through %s', 'orchly' ), 'core' === $orchly_seo['id'] ? __( 'WordPress', 'orchly' ) : $orchly_seo['name'] )
				: $orchly_seo_blocked,
		),
		array(
			$orchly_robots && Settings::allows( 'robots_txt' ),
			! $orchly_robots
				? ( RobotsTxt::physical_file() ? __( 'robots.txt is a file on disk, so it has to be edited on the server', 'orchly' ) : __( 'robots.txt is not served by WordPress on this install', 'orchly' ) )
				: __( 'Edit robots.txt', 'orchly' ),
		),
		array( Settings::allows( 'redirects' ), __( 'Add and remove redirects', 'orchly' ) ),
		array(
			$orchly_prefs['track_bots'] || $orchly_prefs['track_referrals'],
			$orchly_prefs['track_bots'] || $orchly_prefs['track_referrals'] ? __( 'Track AI crawlers and visits from AI assistants', 'orchly' ) : __( 'AI traffic tracking is turned off in Settings', 'orchly' ),
		),
	);
	?>
	<ul class="o-caps">
		<?php foreach ( $orchly_caps as $orchly_cap ) : ?>
			<li class="o-cap<?php echo $orchly_cap[0] ? '' : ' is-off'; ?>">
				<?php if ( $orchly_cap[0] ) : ?>
					<svg class="o-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>
				<?php else : ?>
					<svg class="o-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>
				<?php endif; ?>
				<span><?php echo esc_html( $orchly_cap[1] ); ?></span>
			</li>
		<?php endforeach; ?>
	</ul>
</section>

<section class="o-section">
	<div class="o-section__head">
		<div>
			<h2 class="o-h2"><?php esc_html_e( 'Recent changes', 'orchly' ); ?></h2>
			<p class="o-hint"><?php esc_html_e( 'Everything Orchly changed on this site, with undo.', 'orchly' ); ?></p>
		</div>
		<?php if ( $orchly_recent['total'] > 0 ) : ?>
			<a class="o-link" href="<?php echo esc_url( Admin::url( 'changes' ) ); ?>"><?php esc_html_e( 'All changes', 'orchly' ); ?></a>
		<?php endif; ?>
	</div>
	<?php
	$orchly_items   = $orchly_recent['items'];
	$orchly_compact = true;
	require ORCHLY_DIR . 'admin/views/change-table.php';
	?>
</section>
