<?php
/**
 * Connection key, the account Orchly acts as, what Orchly may do, tracking, retention, and site details.
 *
 * @package Orchly
 */

use Orchly\Admin\Admin;
use Orchly\Api\Client;
use Orchly\Content\Acf;
use Orchly\Rest\Controller;
use Orchly\Robots\RobotsTxt;
use Orchly\Seo\Detector;
use Orchly\Settings;
use Orchly\Support\Crypto;
use Orchly\Tracking\Queue;

defined( 'ABSPATH' ) || exit;

$orchly_connection = Settings::connection();
$orchly_prefs      = Settings::prefs();
$orchly_key        = Settings::key();
$orchly_has_key    = Settings::has_key();
$orchly_user       = $orchly_connection['user_id'] ? get_userdata( $orchly_connection['user_id'] ) : false;
$orchly_seo        = Detector::primary();
$orchly_seo_reason = Admin::seo_blocked_reason();
?>

<section class="o-section">
	<div class="o-section__head">
		<div>
			<h2 class="o-h2"><?php esc_html_e( 'Connection', 'orchly' ); ?></h2>
			<p class="o-hint"><?php esc_html_e( 'The key from Orchly, Settings, Integrations, WordPress. It is stored encrypted.', 'orchly' ); ?></p>
		</div>
	</div>

	<?php if ( Settings::key_unreadable() ) : ?>
		<div class="o-callout o-callout--rose">
			<?php esc_html_e( "WordPress's security keys changed, so the saved key can no longer be read. Paste the key again.", 'orchly' ); ?>
		</div>
	<?php elseif ( '' !== $orchly_key ) : ?>
		<div class="o-row">
			<div class="o-row__label"><?php esc_html_e( 'Current key', 'orchly' ); ?></div>
			<div class="o-row__value"><code class="o-key"><?php echo esc_html( substr( $orchly_key, 0, 10 ) . str_repeat( '•', 12 ) . substr( $orchly_key, -4 ) ); ?></code></div>
		</div>
	<?php endif; ?>

	<div class="o-row">
		<div class="o-row__label"><?php echo $orchly_has_key ? esc_html__( 'Replace key', 'orchly' ) : esc_html__( 'Connection key', 'orchly' ); ?></div>
		<div class="o-row__value">
			<?php
			$orchly_return_tab = 'settings';
			$orchly_button     = $orchly_has_key ? __( 'Save key', 'orchly' ) : __( 'Connect', 'orchly' );
			require ORCHLY_DIR . 'admin/views/connect-form.php';
			?>
		</div>
	</div>

	<?php if ( $orchly_has_key ) : ?>
		<div class="o-row">
			<div class="o-row__label"><?php esc_html_e( 'Acts as', 'orchly' ); ?></div>
			<div class="o-row__value o-row__value--inline">
				<span>
					<?php
					echo $orchly_user
						? esc_html( $orchly_user->display_name )
						: '<span class="o-chip o-chip--rose">' . esc_html__( 'No valid user', 'orchly' ) . '</span>';
					?>
				</span>
				<?php if ( ! $orchly_user || get_current_user_id() !== (int) $orchly_user->ID ) : ?>
					<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
						<input type="hidden" name="action" value="orchly_use_my_account">
						<?php wp_nonce_field( 'orchly_use_my_account' ); ?>
						<button type="submit" class="o-btn o-btn--outline o-btn--sm"><?php esc_html_e( 'Use my account', 'orchly' ); ?></button>
					</form>
				<?php endif; ?>
			</div>
		</div>

		<div class="o-row">
			<div class="o-row__label"><?php esc_html_e( 'Disconnect', 'orchly' ); ?></div>
			<div class="o-row__value">
				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" data-orchly-confirm="<?php esc_attr_e( 'Disconnect Orchly? Publishing, fixes and tracking stop. Changes already made stay in place.', 'orchly' ); ?>">
					<input type="hidden" name="action" value="orchly_disconnect">
					<?php wp_nonce_field( 'orchly_disconnect' ); ?>
					<button type="submit" class="o-btn o-btn--danger o-btn--sm"><?php esc_html_e( 'Disconnect', 'orchly' ); ?></button>
				</form>
			</div>
		</div>
	<?php endif; ?>
</section>

<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
	<input type="hidden" name="action" value="orchly_save_settings">
	<?php wp_nonce_field( 'orchly_save_settings' ); ?>

	<section class="o-section">
		<div class="o-section__head">
			<div>
				<h2 class="o-h2"><?php esc_html_e( 'What Orchly may change', 'orchly' ); ?></h2>
				<p class="o-hint"><?php esc_html_e( 'Anything switched off is refused on this site, whatever is approved in Orchly. Undo always works.', 'orchly' ); ?></p>
			</div>
		</div>
		<?php
		$orchly_permissions = array(
			'create_content'  => array( __( 'Create posts and pages', 'orchly' ), __( 'New content from Orchly, as drafts unless publishing is also allowed.', 'orchly' ) ),
			'publish_content' => array( __( 'Publish live', 'orchly' ), __( 'Publish, schedule or make content private. Off means Orchly only saves drafts for you to review.', 'orchly' ) ),
			'edit_content'    => array( __( 'Edit existing posts and pages', 'orchly' ), __( 'Update content and fix things like broken links in page bodies.', 'orchly' ) ),
			'seo'             => array( __( 'SEO changes', 'orchly' ), __( 'Titles, descriptions, canonical URLs, robots directives, social tags and structured data.', 'orchly' ) ),
			'redirects'       => array( __( 'Redirects', 'orchly' ), __( 'Add and remove redirects for moved or removed pages.', 'orchly' ) ),
			'robots_txt'      => array( __( 'robots.txt', 'orchly' ), __( 'Replace the robots.txt WordPress serves.', 'orchly' ) ),
		);
		foreach ( $orchly_permissions as $orchly_scope => $orchly_copy ) :
			?>
			<label class="o-toggle">
				<span>
					<span class="o-toggle__title"><?php echo esc_html( $orchly_copy[0] ); ?></span>
					<span class="o-toggle__hint"><?php echo esc_html( $orchly_copy[1] ); ?></span>
				</span>
				<span class="o-switch"><input type="checkbox" name="permissions[<?php echo esc_attr( $orchly_scope ); ?>]" value="1" <?php checked( $orchly_prefs['permissions'][ $orchly_scope ] ); ?>><span class="o-switch__track"></span></span>
			</label>
		<?php endforeach; ?>
	</section>

	<section class="o-section">
		<div class="o-section__head">
			<div>
				<h2 class="o-h2"><?php esc_html_e( 'SEO output', 'orchly' ); ?></h2>
				<p class="o-hint">
					<?php
					if ( 'unsupported' === $orchly_seo['id'] ) {
						echo esc_html( (string) $orchly_seo_reason );
					} elseif ( 'core' === $orchly_seo['id'] ) {
						esc_html_e( 'No SEO plugin is active, so Orchly prints these tags itself.', 'orchly' );
					} else {
						/* translators: %s: SEO plugin name. */
						echo esc_html( sprintf( __( 'Values go through %s, so pages never get duplicate tags.', 'orchly' ), $orchly_seo['name'] ) );
					}
					?>
				</p>
			</div>
		</div>
		<label class="o-toggle">
			<span>
				<span class="o-toggle__title"><?php esc_html_e( 'Show SEO changes from Orchly', 'orchly' ); ?></span>
				<span class="o-toggle__hint"><?php esc_html_e( 'Turning this off hides Orchly titles, descriptions, canonical, robots and schema. Nothing is deleted.', 'orchly' ); ?></span>
			</span>
			<span class="o-switch"><input type="checkbox" name="seo_output" value="1" <?php checked( $orchly_prefs['seo_output'] ); ?>><span class="o-switch__track"></span></span>
		</label>
	</section>

	<section class="o-section">
		<div class="o-section__head">
			<div>
				<h2 class="o-h2"><?php esc_html_e( 'AI traffic', 'orchly' ); ?></h2>
				<p class="o-hint"><?php esc_html_e( 'Only AI crawlers and AI assistant visits are sent. No cookies are set.', 'orchly' ); ?></p>
			</div>
		</div>
		<label class="o-toggle">
			<span>
				<span class="o-toggle__title"><?php esc_html_e( 'Count AI crawler visits', 'orchly' ); ?></span>
				<span class="o-toggle__hint"><?php esc_html_e( 'GPTBot, ClaudeBot, PerplexityBot and other crawlers, from the server.', 'orchly' ); ?></span>
			</span>
			<span class="o-switch"><input type="checkbox" name="track_bots" value="1" <?php checked( $orchly_prefs['track_bots'] ); ?>><span class="o-switch__track"></span></span>
		</label>
		<label class="o-toggle">
			<span>
				<span class="o-toggle__title"><?php esc_html_e( 'Count visits from AI assistants', 'orchly' ); ?></span>
				<span class="o-toggle__hint"><?php esc_html_e( 'People who clicked through from ChatGPT, Perplexity, Claude, Gemini or Copilot.', 'orchly' ); ?></span>
			</span>
			<span class="o-switch"><input type="checkbox" name="track_referrals" value="1" <?php checked( $orchly_prefs['track_referrals'] ); ?>><span class="o-switch__track"></span></span>
		</label>
	</section>

	<div class="o-actions">
		<button type="submit" class="o-btn o-btn--primary"><?php esc_html_e( 'Save settings', 'orchly' ); ?></button>
	</div>
</form>

<section class="o-section">
	<div class="o-section__head">
		<div>
			<h2 class="o-h2"><?php esc_html_e( 'Site details', 'orchly' ); ?></h2>
			<p class="o-hint"><?php esc_html_e( 'Useful when contacting Orchly support.', 'orchly' ); ?></p>
		</div>
	</div>
	<?php
	$orchly_cache       = Client::detect_cache();
	$orchly_seo_plugins = Detector::active();
	$orchly_acf         = Acf::version();
	$orchly_details     = array(
		__( 'Plugin version', 'orchly' ) => ORCHLY_VERSION,
		__( 'REST endpoint', 'orchly' )  => get_rest_url( null, Controller::NS . '/' ),
		__( 'SEO plugins', 'orchly' )    => $orchly_seo_plugins
			? implode(
				', ',
				array_map(
					static function ( $plugin ) {
						/* translators: %s: SEO plugin name and version. */
						return $plugin['supported'] ? trim( $plugin['name'] . ' ' . $plugin['version'] ) : sprintf( __( '%s (not supported)', 'orchly' ), trim( $plugin['name'] . ' ' . $plugin['version'] ) );
					},
					$orchly_seo_plugins
				)
			)
			: __( 'None', 'orchly' ),
		__( 'Custom fields', 'orchly' )  => null !== $orchly_acf ? trim( 'Advanced Custom Fields ' . $orchly_acf ) : __( 'WordPress custom fields only', 'orchly' ),
		__( 'Page cache', 'orchly' )     => $orchly_cache ? $orchly_cache : __( 'None detected', 'orchly' ),
		__( 'robots.txt', 'orchly' )     => RobotsTxt::available() ? __( 'Served by WordPress', 'orchly' ) : ( RobotsTxt::physical_file() ? __( 'File on disk', 'orchly' ) : __( 'Not served by WordPress', 'orchly' ) ),
		__( 'Key storage', 'orchly' )    => Crypto::available() ? __( 'Encrypted with this site’s security keys', 'orchly' ) : __( 'Not encrypted (libsodium unavailable)', 'orchly' ),
		__( 'Visits waiting', 'orchly' ) => number_format_i18n( Queue::pending_count() ),
		__( 'Workspace ID', 'orchly' )   => '' !== $orchly_connection['workspace_id'] ? $orchly_connection['workspace_id'] : __( 'Not connected', 'orchly' ),
	);
	?>
	<dl class="o-details">
		<?php foreach ( $orchly_details as $orchly_label => $orchly_value ) : ?>
			<dt><?php echo esc_html( $orchly_label ); ?></dt>
			<dd><code><?php echo esc_html( $orchly_value ); ?></code></dd>
		<?php endforeach; ?>
	</dl>
</section>
