<?php
/**
 * Encryption for the connection key at rest.
 *
 * The key is encrypted with a secret derived from WordPress's `LOGGED_IN_KEY` and `LOGGED_IN_SALT`,
 * which live in wp-config.php, not the database. A leaked database dump or backup therefore does not
 * leak a key that can write to the site. If those salts are changed (some security plugins rotate
 * them), the stored key can no longer be read and an administrator pastes it again; the admin screen
 * says so.
 *
 * libsodium ships with PHP 7.2+, and WordPress 5.2+ bundles sodium_compat for hosts without it, so
 * this works everywhere the plugin runs. Keys saved before encryption was available still read.
 *
 * @package Orchly
 */

namespace Orchly\Support;

defined( 'ABSPATH' ) || exit;

/**
 * Authenticated symmetric encryption for small secrets.
 */
final class Crypto {

	const PREFIX = 'orchly:v1:';

	/** SODIUM_CRYPTO_SECRETBOX_NONCEBYTES, spelled out so sodium_compat's constants are not needed. */
	const NONCE_BYTES = 24;

	/**
	 * Whether this PHP can encrypt.
	 */
	public static function available(): bool {
		return function_exists( 'sodium_crypto_secretbox' ) && function_exists( 'sodium_crypto_secretbox_open' );
	}

	/**
	 * Encrypt a value for storage.
	 *
	 * @param string $plain Value.
	 */
	public static function encrypt( string $plain ): string {
		if ( ! self::available() || '' === $plain ) {
			return $plain;
		}
		try {
			$nonce = random_bytes( self::NONCE_BYTES );
			// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- Binary ciphertext stored as text.
			return self::PREFIX . base64_encode( $nonce . sodium_crypto_secretbox( $plain, $nonce, self::secret() ) );
		} catch ( \Throwable $e ) {
			return $plain;
		}
	}

	/**
	 * Decrypt a stored value.
	 *
	 * @param string $stored Value from encrypt(), or a plain value stored before encryption.
	 * @return string|null Null when it cannot be decrypted (the salts changed, or it was tampered with).
	 */
	public static function decrypt( string $stored ): ?string {
		if ( 0 !== strpos( $stored, self::PREFIX ) ) {
			return $stored;
		}
		if ( ! self::available() ) {
			return null;
		}
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- Reverses encrypt().
		$raw = base64_decode( substr( $stored, strlen( self::PREFIX ) ), true );
		if ( false === $raw || strlen( $raw ) <= self::NONCE_BYTES ) {
			return null;
		}
		try {
			$plain = sodium_crypto_secretbox_open( substr( $raw, self::NONCE_BYTES ), substr( $raw, 0, self::NONCE_BYTES ), self::secret() );
		} catch ( \Throwable $e ) {
			return null;
		}
		return false === $plain ? null : $plain;
	}

	/**
	 * 32-byte secret from the site's logged-in key and salt.
	 */
	private static function secret(): string {
		return hash( 'sha256', 'orchly-connection-key|' . wp_salt( 'logged_in' ), true );
	}
}
