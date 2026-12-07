<?php
/**
 * The key field. Shared by the first-run screen and Settings.
 *
 * @package Orchly
 * @var string $orchly_return_tab Tab to come back to.
 * @var string $orchly_button     Button label.
 */

defined( 'ABSPATH' ) || exit;
?>
<form class="o-key-form" method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
	<input type="hidden" name="action" value="orchly_connect">
	<input type="hidden" name="return_tab" value="<?php echo esc_attr( $orchly_return_tab ); ?>">
	<?php wp_nonce_field( 'orchly_connect' ); ?>
	<label class="screen-reader-text" for="orchly-key"><?php esc_html_e( 'Connection key', 'orchly' ); ?></label>
	<input
		id="orchly-key"
		class="o-input o-input--mono"
		type="text"
		name="orchly_key"
		placeholder="orchly_wp_..."
		autocomplete="off"
		autocapitalize="off"
		spellcheck="false"
		required
	>
	<button type="submit" class="o-btn o-btn--primary"><?php echo esc_html( $orchly_button ); ?></button>
</form>
