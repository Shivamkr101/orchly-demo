<?php
/**
 * Active redirect rules, with how often each is used.
 *
 * @package Orchly
 */

use Orchly\Admin\Admin;
use Orchly\Redirects\Redirects;
use Orchly\Support\Util;

defined( 'ABSPATH' ) || exit;

$orchly_page      = isset( $_GET['paged'] ) ? max( 1, (int) $_GET['paged'] ) : 1; // phpcs:ignore WordPress.Security.NonceVerification.Recommended
$orchly_redirects = Redirects::all( 50, $orchly_page );
$orchly_origin    = Util::origin();
?>
<div class="o-section__head">
	<div>
		<h2 class="o-h2"><?php esc_html_e( 'Redirects', 'orchly' ); ?></h2>
		<p class="o-hint"><?php esc_html_e( 'Rules Orchly added. They run before other redirect plugins.', 'orchly' ); ?></p>
	</div>
</div>

<?php if ( empty( $orchly_redirects['items'] ) ) : ?>
	<div class="o-empty o-empty--compact">
		<div class="o-empty__art">
			<div class="o-empty__grid"></div>
			<div class="o-empty__tile">
				<svg class="o-icon o-icon--lg" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13"/></svg>
			</div>
		</div>
		<p class="o-empty__title"><?php esc_html_e( 'No redirects', 'orchly' ); ?></p>
		<p class="o-empty__text"><?php esc_html_e( 'Redirects Orchly adds to fix moved or broken pages appear here.', 'orchly' ); ?></p>
	</div>
<?php else : ?>
	<div class="o-table-wrap">
		<table class="o-table">
			<thead>
				<tr>
					<th><?php esc_html_e( 'From', 'orchly' ); ?></th>
					<th><?php esc_html_e( 'To', 'orchly' ); ?></th>
					<th><?php esc_html_e( 'Type', 'orchly' ); ?></th>
					<th><?php esc_html_e( 'Used', 'orchly' ); ?></th>
					<th><?php esc_html_e( 'Updated', 'orchly' ); ?></th>
					<th class="o-table__actions"><span class="screen-reader-text"><?php esc_html_e( 'Remove', 'orchly' ); ?></span></th>
				</tr>
			</thead>
			<tbody>
				<?php foreach ( $orchly_redirects['items'] as $orchly_rule ) : ?>
					<?php $orchly_prefix = 'prefix' === $orchly_rule['match']; ?>
					<tr>
						<td>
							<?php if ( $orchly_prefix ) : ?>
								<code><?php echo esc_html( $orchly_rule['source'] ); ?></code>
							<?php else : ?>
								<a href="<?php echo esc_url( $orchly_origin . $orchly_rule['source'] ); ?>" target="_blank" rel="noopener"><code><?php echo esc_html( $orchly_rule['source'] ); ?></code></a>
							<?php endif; ?>
						</td>
						<td>
							<?php if ( 410 === $orchly_rule['status'] ) : ?>
								<span class="o-muted"><?php esc_html_e( 'Removed page', 'orchly' ); ?></span>
							<?php else : ?>
								<code><?php echo esc_html( $orchly_rule['target'] ); ?></code>
							<?php endif; ?>
						</td>
						<td>
							<span class="o-chip o-chip--<?php echo 410 === $orchly_rule['status'] ? 'rose' : ( in_array( $orchly_rule['status'], array( 301, 308 ), true ) ? 'green' : 'amber' ); ?>"><?php echo esc_html( (string) $orchly_rule['status'] ); ?></span>
							<?php if ( $orchly_prefix ) : ?>
								<span class="o-chip o-chip--slate"><?php esc_html_e( 'Everything under', 'orchly' ); ?></span>
							<?php endif; ?>
						</td>
						<td class="o-table__when">
							<?php echo esc_html( number_format_i18n( $orchly_rule['hits'] ) ); ?>
							<?php if ( $orchly_rule['last_hit_at'] ) : ?>
								<span class="o-muted"><?php echo esc_html( Admin::ago( $orchly_rule['last_hit_at'] ) ); ?></span>
							<?php endif; ?>
						</td>
						<td class="o-table__when"><?php echo esc_html( Admin::ago( $orchly_rule['updated_at'] ) ); ?></td>
						<td class="o-table__actions">
							<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" data-orchly-confirm="<?php esc_attr_e( 'Remove this redirect? Visitors to the old address will no longer be sent on.', 'orchly' ); ?>">
								<input type="hidden" name="action" value="orchly_remove_redirect">
								<input type="hidden" name="source" value="<?php echo esc_attr( $orchly_rule['source'] ); ?>">
								<?php wp_nonce_field( 'orchly_remove_redirect' ); ?>
								<button type="submit" class="o-btn o-btn--ghost o-btn--sm"><?php esc_html_e( 'Remove', 'orchly' ); ?></button>
							</form>
						</td>
					</tr>
				<?php endforeach; ?>
			</tbody>
		</table>
	</div>
	<?php
	$orchly_pages = (int) ceil( $orchly_redirects['total'] / 50 );
	if ( $orchly_pages > 1 ) :
		?>
		<div class="o-pagination">
			<?php
			echo wp_kses_post(
				(string) paginate_links(
					array(
						'base'    => add_query_arg( 'paged', '%#%', Admin::url( 'redirects' ) ),
						'format'  => '',
						'current' => $orchly_page,
						'total'   => $orchly_pages,
					)
				)
			);
			?>
		</div>
	<?php endif; ?>
<?php endif; ?>
