<?php
/**
 * What PHPStan needs to know without booting WordPress: constants the plugin and wp-config.php define at
 * load time, and signatures of the Advanced Custom Fields functions the plugin calls when ACF is active.
 *
 * @package Orchly
 */

define( 'ORCHLY_VERSION', '0.0.0' );
define( 'ORCHLY_API_VERSION', 2 );
define( 'ORCHLY_FILE', __DIR__ . '/../wordpress-plugin/orchly.php' );
define( 'ORCHLY_DIR', __DIR__ . '/../wordpress-plugin/' );
define( 'ORCHLY_URL', 'https://example.com/wp-content/plugins/orchly/' );
define( 'ORCHLY_API_URL', 'https://app.orchly.ai' );
define( 'DB_NAME', 'wordpress' );

/**
 * ACF: a field definition by key or name.
 *
 * @param string $selector Field key or name.
 * @return array<string, mixed>|false
 */
function acf_get_field( $selector ) {
	return false;
}

/**
 * ACF: save a field value.
 *
 * @param string    $selector Field key or name.
 * @param mixed     $value    Value.
 * @param int|false $post_id  Post ID.
 */
function update_field( $selector, $value, $post_id = false ): bool {
	return true;
}

/**
 * ACF: delete a field value.
 *
 * @param string    $selector Field key or name.
 * @param int|false $post_id  Post ID.
 */
function delete_field( $selector, $post_id = false ): bool {
	return true;
}

/**
 * ACF: a field value.
 *
 * @param string    $selector     Field key or name.
 * @param int|false $post_id      Post ID.
 * @param bool      $format_value Format the value.
 * @return mixed
 */
function get_field( $selector, $post_id = false, $format_value = true ) {
	return null;
}

/**
 * ACF: every field on a post.
 *
 * @param int|false $post_id      Post ID.
 * @param bool      $format_value Format values.
 * @return array<string, array<string, mixed>>|false
 */
function get_field_objects( $post_id = false, $format_value = true ) {
	return false;
}
