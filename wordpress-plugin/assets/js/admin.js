/* Orchly admin: undo buttons, confirmations, and the Overview's live numbers. No dependencies. */
( function () {
	'use strict';

	var config = window.orchlyAdmin || {};
	var i18n = config.i18n || {};

	document.addEventListener( 'submit', function ( event ) {
		var form = event.target;
		var message = form && form.getAttribute && form.getAttribute( 'data-orchly-confirm' );
		if ( message && ! window.confirm( message ) ) {
			event.preventDefault();
		}
	} );

	function undo( button, force ) {
		var body = new FormData();
		body.append( 'action', 'orchly_undo' );
		body.append( 'nonce', config.nonce );
		body.append( 'id', button.getAttribute( 'data-orchly-undo' ) );
		if ( force ) {
			body.append( 'force', '1' );
		}

		var label = button.textContent;
		button.disabled = true;
		button.textContent = i18n.working;

		return fetch( config.ajaxUrl, { method: 'POST', body: body, credentials: 'same-origin' } )
			.then( function ( response ) {
				return response.json();
			} )
			.then( function ( result ) {
				if ( result && result.ok ) {
					var row = button.closest( 'tr' );
					var chip = document.createElement( 'span' );
					chip.className = 'o-chip o-chip--slate';
					chip.textContent = i18n.undone;
					button.replaceWith( chip );
					if ( row ) {
						row.classList.add( 'is-undone' );
					}
					return;
				}
				button.disabled = false;
				button.textContent = label;
				var code = result && result.error && result.error.code;
				if ( code === 'orchly_conflict' && ! force ) {
					if ( window.confirm( i18n.confirmConflict ) ) {
						undo( button, true );
					}
					return;
				}
				window.alert( ( result && result.error && result.error.message ) || i18n.failed );
			} )
			.catch( function () {
				button.disabled = false;
				button.textContent = label;
				window.alert( i18n.failed );
			} );
	}

	document.addEventListener( 'click', function ( event ) {
		var button = event.target.closest && event.target.closest( '[data-orchly-undo]' );
		if ( ! button || button.disabled ) {
			return;
		}
		if ( window.confirm( i18n.confirmUndo ) ) {
			undo( button, false );
		}
	} );

	// ── Overview numbers. Drawn from the last saved answer at once, then refreshed from Orchly.

	var root = document.querySelector( '[data-orchly-stats]' );
	if ( ! root || ! config.statsNonce ) {
		return;
	}

	var locale = document.documentElement.lang || undefined;
	var SVG_NS = 'http://www.w3.org/2000/svg';
	var chartSeries = null;

	function el( tag, className, text ) {
		var node = document.createElement( tag );
		if ( className ) {
			node.className = className;
		}
		if ( text !== undefined ) {
			node.textContent = text;
		}
		return node;
	}

	function svg( tag, attrs ) {
		var node = document.createElementNS( SVG_NS, tag );
		Object.keys( attrs ).forEach( function ( key ) {
			node.setAttribute( key, attrs[ key ] );
		} );
		return node;
	}

	function formatNumber( n ) {
		try {
			return new Intl.NumberFormat( locale ).format( n || 0 );
		} catch ( e ) {
			return String( n || 0 );
		}
	}

	function formatDay( iso ) {
		try {
			return new Date( iso + 'T00:00:00Z' ).toLocaleDateString( locale, { month: 'short', day: 'numeric', timeZone: 'UTC' } );
		} catch ( e ) {
			return iso;
		}
	}

	function timeAgo( iso ) {
		var then = Date.parse( iso );
		if ( ! then ) {
			return '';
		}
		var minutes = Math.round( ( then - Date.now() ) / 60000 );
		try {
			var rtf = new Intl.RelativeTimeFormat( locale, { numeric: 'auto' } );
			if ( Math.abs( minutes ) < 60 ) {
				return rtf.format( minutes, 'minute' );
			}
			if ( Math.abs( minutes ) < 1440 ) {
				return rtf.format( Math.round( minutes / 60 ), 'hour' );
			}
			return rtf.format( Math.round( minutes / 1440 ), 'day' );
		} catch ( e ) {
			return new Date( then ).toLocaleString();
		}
	}

	function setNote( text ) {
		var note = root.querySelector( '[data-orchly-stats-note]' );
		if ( note ) {
			note.textContent = text || '';
			note.hidden = ! text;
		}
	}

	function changeChip( pct ) {
		if ( typeof pct !== 'number' ) {
			return null;
		}
		var rounded = Math.round( pct );
		return el( 'span', 'o-chip o-chip--' + ( rounded > 0 ? 'green' : rounded < 0 ? 'rose' : 'slate' ), ( rounded > 0 ? '+' : '' ) + rounded + '%' );
	}

	function infoIcon( text ) {
		var wrap = el( 'span', 'o-info' );
		wrap.tabIndex = 0;
		wrap.setAttribute( 'role', 'img' );
		wrap.setAttribute( 'aria-label', text );
		wrap.setAttribute( 'data-tip', text );
		var icon = svg( 'svg', { class: 'o-icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' } );
		icon.appendChild( svg( 'circle', { cx: 12, cy: 12, r: 10 } ) );
		icon.appendChild( svg( 'path', { d: 'M12 16v-4M12 8h.01' } ) );
		wrap.appendChild( icon );
		return wrap;
	}

	function metricRow( label, value, pct, tip ) {
		var row = el( 'div', 'o-platform__row' );
		var name = el( 'span', 'o-platform__label', label );
		if ( tip ) {
			name.appendChild( infoIcon( tip ) );
		}
		var val = el( 'span', 'o-platform__value' );
		val.appendChild( el( 'span', 'o-platform__number', formatNumber( value ) ) );
		var chip = changeChip( pct );
		if ( chip ) {
			val.appendChild( chip );
		}
		row.appendChild( name );
		row.appendChild( val );
		return row;
	}

	function platformCard( p ) {
		var card = el( 'div', 'o-platform' + ( p.all ? ' is-all' : '' ) );
		var head = el( 'div', 'o-platform__head' );
		if ( ! p.all ) {
			var mark = el( 'span', 'o-platform__mark', ( p.name || '?' ).charAt( 0 ).toUpperCase() );
			if ( p.logo ) {
				var img = el( 'img', 'o-platform__logo' );
				img.alt = '';
				img.width = 18;
				img.height = 18;
				img.addEventListener( 'error', function () {
					img.replaceWith( mark );
				} );
				img.src = p.logo;
				head.appendChild( img );
			} else {
				head.appendChild( mark );
			}
		}
		head.appendChild( el( 'span', 'o-platform__name', p.name ) );
		if ( p.sub ) {
			head.appendChild( el( 'span', 'o-platform__sub', p.sub ) );
		}
		card.appendChild( head );
		card.appendChild( metricRow( i18n.bot, p.bot, p.botChange, p.all ? i18n.botTip : '' ) );
		card.appendChild( metricRow( i18n.human, p.human, p.humanChange, p.all ? i18n.humanTip : '' ) );
		return card;
	}

	function renderSkeleton() {
		var box = root.querySelector( '[data-orchly-platforms]' );
		box.textContent = '';
		for ( var i = 0; i < 4; i++ ) {
			box.appendChild( el( 'div', 'o-platform is-skeleton' ) );
		}
	}

	function renderPlatforms( traffic ) {
		var box = root.querySelector( '[data-orchly-platforms]' );
		var crawler = traffic.crawler_visits || {};
		var referral = traffic.referral_visits || {};
		box.textContent = '';
		box.appendChild( platformCard( {
			all: true,
			name: i18n.allPlatforms,
			bot: crawler.total,
			human: referral.total,
			botChange: crawler.change_pct,
			humanChange: referral.change_pct,
		} ) );
		( traffic.platforms || [] ).forEach( function ( p ) {
			box.appendChild( platformCard( {
				name: p.name || p.platform,
				logo: p.logo,
				bot: p.bot,
				human: p.human,
				botChange: p.bot_change_pct,
				humanChange: p.human_change_pct,
			} ) );
		} );
		var others = traffic.others;
		if ( others && ( others.bot || others.human ) ) {
			box.appendChild( platformCard( {
				name: i18n.others,
				sub: i18n.othersSub.replace( '%s', formatNumber( others.platforms ) ),
				bot: others.bot,
				human: others.human,
			} ) );
		}
	}

	/** A round axis maximum: 4, 10, 20, 50, 100... */
	function niceMax( n ) {
		if ( n <= 4 ) {
			return 4;
		}
		var power = Math.pow( 10, Math.floor( Math.log( n ) / Math.LN10 ) );
		var m = n / power;
		return ( m <= 2 ? 2 : m <= 5 ? 5 : 10 ) * power;
	}

	function renderChart( series ) {
		var box = root.querySelector( '[data-orchly-chart]' );
		var canvas = box.querySelector( '[data-orchly-chart-canvas]' );
		chartSeries = series;
		canvas.textContent = '';
		if ( ! series || ! series.length ) {
			box.hidden = true;
			return;
		}
		box.hidden = false;

		var width = Math.max( 280, canvas.clientWidth || 600 );
		var height = 200;
		var left = 36;
		var right = 8;
		var top = 10;
		var bottom = 24;
		var plotW = width - left - right;
		var plotH = height - top - bottom;
		var max = 0;
		series.forEach( function ( d ) {
			max = Math.max( max, d.bot || 0, d.human || 0 );
		} );
		var yMax = niceMax( max );
		var last = series.length - 1;
		var x = function ( i ) {
			return left + ( last ? ( i * plotW ) / last : plotW / 2 );
		};
		var y = function ( v ) {
			return top + plotH - ( ( v || 0 ) / yMax ) * plotH;
		};

		var chart = svg( 'svg', { width: width, height: height, viewBox: '0 0 ' + width + ' ' + height, role: 'img', 'aria-label': i18n.chartLabel } );
		[ 0, yMax / 2, yMax ].forEach( function ( tick ) {
			chart.appendChild( svg( 'line', { x1: left, x2: width - right, y1: y( tick ), y2: y( tick ), class: 'o-chart__grid' } ) );
			var label = svg( 'text', { x: left - 8, y: y( tick ) + 4, 'text-anchor': 'end', class: 'o-chart__axis' } );
			label.textContent = formatNumber( tick );
			chart.appendChild( label );
		} );
		[ 0, Math.floor( last / 2 ), last ].forEach( function ( i, n ) {
			var label = svg( 'text', { x: x( i ), y: height - 6, 'text-anchor': n === 0 ? 'start' : n === 2 ? 'end' : 'middle', class: 'o-chart__axis' } );
			label.textContent = formatDay( series[ i ].date );
			chart.appendChild( label );
		} );
		[ [ 'human', 'o-chart__human' ], [ 'bot', 'o-chart__bot' ] ].forEach( function ( line ) {
			var path = series.map( function ( d, i ) {
				return ( i ? 'L' : 'M' ) + x( i ).toFixed( 1 ) + ' ' + y( d[ line[ 0 ] ] ).toFixed( 1 );
			} ).join( ' ' );
			chart.appendChild( svg( 'path', { d: path + ' L' + x( last ).toFixed( 1 ) + ' ' + y( 0 ) + ' L' + x( 0 ).toFixed( 1 ) + ' ' + y( 0 ) + ' Z', class: line[ 1 ] + ' o-chart__area' } ) );
			chart.appendChild( svg( 'path', { d: path, class: line[ 1 ] + ' o-chart__line' } ) );
		} );
		var cursor = svg( 'line', { x1: 0, x2: 0, y1: top, y2: top + plotH, class: 'o-chart__cursor', visibility: 'hidden' } );
		chart.appendChild( cursor );
		canvas.appendChild( chart );

		if ( ! max ) {
			canvas.appendChild( el( 'div', 'o-chart__empty', i18n.noTraffic ) );
		}

		var tip = el( 'div', 'o-chart__tip' );
		tip.hidden = true;
		canvas.appendChild( tip );

		chart.addEventListener( 'mousemove', function ( event ) {
			var rect = chart.getBoundingClientRect();
			var px = ( event.clientX - rect.left ) * ( width / rect.width );
			var i = Math.max( 0, Math.min( last, Math.round( ( ( px - left ) / plotW ) * last ) ) );
			var d = series[ i ];
			cursor.setAttribute( 'x1', x( i ) );
			cursor.setAttribute( 'x2', x( i ) );
			cursor.setAttribute( 'visibility', 'visible' );
			tip.textContent = '';
			tip.appendChild( el( 'strong', '', formatDay( d.date ) ) );
			tip.appendChild( el( 'span', 'o-chart__tip-bot', i18n.bot + ' ' + formatNumber( d.bot ) ) );
			tip.appendChild( el( 'span', 'o-chart__tip-human', i18n.human + ' ' + formatNumber( d.human ) ) );
			tip.style.left = ( x( i ) * rect.width ) / width + 'px';
			tip.style.top = ( y( Math.max( d.bot || 0, d.human || 0 ) ) * rect.height ) / height + 'px';
			tip.hidden = false;
		} );
		chart.addEventListener( 'mouseleave', function () {
			cursor.setAttribute( 'visibility', 'hidden' );
			tip.hidden = true;
		} );
	}

	/** Content counts come from this site's change log, not from Orchly, so they render even when Orchly is down. */
	function renderContent( content ) {
		[ 'published', 'updated' ].forEach( function ( name ) {
			var value = document.querySelector( '[data-stat="' + name + '"] [data-value]' );
			if ( value && typeof content[ name ] === 'number' ) {
				value.textContent = formatNumber( content[ name ] );
			}
		} );
	}

	function render( snapshot ) {
		if ( snapshot && snapshot.content ) {
			renderContent( snapshot.content );
		}
		var data = snapshot && snapshot.stats;
		if ( ! data ) {
			return false;
		}
		var traffic = data.ai_traffic || {};
		renderPlatforms( traffic );
		renderChart( traffic.timeseries || [] );
		var link = root.querySelector( '[data-orchly-stats-link]' );
		if ( link && data.links && data.links.ai_traffic ) {
			link.href = data.links.ai_traffic;
			link.hidden = false;
		}
		setNote( snapshot.stale ? i18n.stale.replace( '%s', timeAgo( snapshot.fetched_at ) ) : '' );
		return true;
	}

	var initial = null;
	try {
		var embedded = document.getElementById( 'orchly-stats-initial' );
		initial = embedded ? JSON.parse( embedded.textContent ) : null;
	} catch ( e ) {
		initial = null;
	}
	var hasInitial = render( initial );
	if ( ! hasInitial ) {
		renderSkeleton();
	}

	function failed() {
		if ( hasInitial ) {
			initial.stale = true;
			render( initial );
			return;
		}
		root.querySelector( '[data-orchly-platforms]' ).textContent = '';
		setNote( i18n.unavailable );
	}

	var body = new FormData();
	body.append( 'action', 'orchly_stats' );
	body.append( 'nonce', config.statsNonce );
	fetch( config.ajaxUrl, { method: 'POST', body: body, credentials: 'same-origin' } )
		.then( function ( response ) {
			return response.json();
		} )
		.then( function ( result ) {
			if ( ! ( result && result.success && render( result.data ) ) ) {
				failed();
			}
		} )
		.catch( failed );

	var resizeTimer = null;
	window.addEventListener( 'resize', function () {
		window.clearTimeout( resizeTimer );
		resizeTimer = window.setTimeout( function () {
			if ( chartSeries ) {
				renderChart( chartSeries );
			}
		}, 150 );
	} );
} )();
