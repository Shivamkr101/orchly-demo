<?php
/**
 * Every change, filterable by kind.
 *
 * @package Orchly
 */

use Orchly\Admin\Admin;
use Orchly\Changes\ChangeLog;

defined( 'ABSPATH' ) || exit;

// phpcs:disable WordPress.Security.NonceVerification.Recommended
$orchly_kind = isset( $_GET['kind'] ) ? sanitize_key( wp_unslash( $_GET['kind'] ) ) : '';
$orchly_page = isset( $_GET['paged'] ) ? max( 1, (int) $_GET['paged'] ) : 1;
// phpcs:enable

$orchly_filters = array(
	''           => __( 'All', 'orchly' ),
	'seo'        => __( 'SEO', 'orchly' ),
	'content'    => __( 'Content edits', 'orchly' ),
	'publish'    => __( 'Publishing', 'orchly' ),
	'redirect'   => __( 'Redirects', 'orchly' ),
	'robots_txt' => __( 'robots.txt', 'orchly' ),
);
if ( ! isset( $orchly_filters[ $orchly_kind ] ) ) {
	$orchly_kind = '';
}

$orchly_result  = ChangeLog::query(
	array(
		'kind'     => $orchly_kind,
		'page'     => $orchly_page,
		'per_page' => 25,
	)
);
$orchly_items   = $orchly_result['items'];
$orchly_compact = false;
?>
<div class="o-section__head">
	<div>
		<h2 class="o-h2"><?php esc_html_e( 'Changes', 'orchly' ); ?></h2>
		<p class="o-hint"><?php esc_html_e( 'Each row keeps the value it replaced. Undo puts it back.', 'orchly' ); ?></p>
	</div>
</div>

<div class="o-filters">
	<?php foreach ( $orchly_filters as $orchly_value => $orchly_label ) : ?>
		<a class="o-filter<?php echo $orchly_value === $orchly_kind ? ' is-active' : ''; ?>" href="<?php echo esc_url( Admin::url( 'changes', '' !== $orchly_value ? array( 'kind' => $orchly_value ) : array() ) ); ?>">
			<?php echo esc_html( $orchly_label ); ?>
		</a>
	<?php endforeach; ?>
</div>

<?php require ORCHLY_DIR . 'admin/views/change-table.php'; ?>

<?php
$orchly_pages = (int) ceil( $orchly_result['total'] / $orchly_result['per_page'] );
if ( $orchly_pages > 1 ) :
	?>
	<div class="o-pagination">
		<?php
		echo wp_kses_post(
			(string) paginate_links(
				array(
					'base'      => add_query_arg( 'paged', '%#%', Admin::url( 'changes', '' !== $orchly_kind ? array( 'kind' => $orchly_kind ) : array() ) ),
					'format'    => '',
					'current'   => $orchly_page,
					'total'     => $orchly_pages,
					'prev_text' => __( 'Previous', 'orchly' ),
					'next_text' => __( 'Next', 'orchly' ),
				)
			)
		);
		?>
	</div>
<?php endif; ?>
