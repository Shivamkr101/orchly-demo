#!/usr/bin/env bash
# Disposable WordPress for developing and testing the Orchly plugin, locally and in CI.
#
#   bash wordpress-plugin-dev/docker.sh up       start WordPress + MariaDB, install SEO plugins, activate Orchly
#   bash wordpress-plugin-dev/docker.sh wp ...   run WP-CLI against it
#   bash wordpress-plugin-dev/docker.sh down     remove the containers, volumes and network
#
# The plugin folder is bind-mounted, so edits are live. Never run `wp plugin delete orchly` against this
# stack: WordPress deletes the plugin folder, which here is the source checkout.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PREFIX="${ORCHLY_WP_PREFIX:-orchly-wp-test}"
NET="$PREFIX-net"
DB="$PREFIX-db"
WEB="$PREFIX-web"
PORT="${ORCHLY_WP_PORT:-8090}"
MOCK_PORT="${ORCHLY_MOCK_PORT:-4545}"
WP_IMAGE="${ORCHLY_WP_IMAGE:-wordpress:6-php8.2-apache}"
CLI_IMAGE="${ORCHLY_CLI_IMAGE:-wordpress:cli-php8.2}"
SEO_PLUGINS=(wordpress-seo seo-by-rank-math all-in-one-seo-pack wp-seopress autodescription)
# "slug=version ..." pins releases for an older WordPress, whose current releases refuse to install.
PLUGIN_VERSIONS="${ORCHLY_PLUGIN_VERSIONS:-}"
# Installed but never left active: tests switch them on one at a time.
TEST_PLUGINS=(advanced-custom-fields squirrly-seo smartcrawl-seo slim-seo surerank seo-simple-pack)

mounts=(
  -v "$PREFIX-html:/var/www/html"
  -v "$ROOT/wordpress-plugin:/var/www/html/wp-content/plugins/orchly"
  -v "$ROOT/wordpress-plugin-dev/mu-plugins:/var/www/html/wp-content/mu-plugins"
)
# The official images eval WORDPRESS_CONFIG_EXTRA from wp-config.php at runtime, so the web and WP-CLI
# containers must both carry it or `wp eval` talks to production Orchly.
CONFIG_EXTRA="define('ORCHLY_API_URL', 'http://host.docker.internal:$MOCK_PORT'); define('ORCHLY_TEST_MOCK_PORT', $MOCK_PORT); define('WP_ENVIRONMENT_TYPE', 'local'); define('SAVEQUERIES', true); define('WP_DEBUG_LOG', true); define('WP_DEBUG_DISPLAY', false); define('AUTOMATIC_UPDATER_DISABLED', true); define('WP_AUTO_UPDATE_CORE', false);"
db_env=(-e WORDPRESS_DB_HOST="$DB" -e WORDPRESS_DB_USER=wp -e WORDPRESS_DB_PASSWORD=wp -e WORDPRESS_DB_NAME=wp -e WORDPRESS_DEBUG=1 -e "WORDPRESS_CONFIG_EXTRA=$CONFIG_EXTRA")

wp() {
  docker run --rm -i --network "$NET" --user 33:33 --add-host=host.docker.internal:host-gateway \
    -e WP_CLI_CACHE_DIR=/tmp/wp-cli-cache "${db_env[@]}" "${mounts[@]}" "$CLI_IMAGE" wp "$@"
}

install_plugin() {
  local version=""
  for pin in $PLUGIN_VERSIONS; do
    [ "${pin%%=*}" = "$1" ] && version="${pin#*=}"
  done
  wp plugin install "$1" ${version:+--version="$version"}
}

running() {
  docker ps --format '{{.Names}}' | grep -qx "$1"
}

up() {
  docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null

  if ! running "$DB"; then
    docker rm -f "$DB" >/dev/null 2>&1 || true
    docker run -d --name "$DB" --network "$NET" \
      -e MARIADB_DATABASE=wp -e MARIADB_USER=wp -e MARIADB_PASSWORD=wp -e MARIADB_ROOT_PASSWORD=root \
      -v "$PREFIX-db:/var/lib/mysql" mariadb:11 >/dev/null
  fi

  if ! running "$WEB"; then
    docker rm -f "$WEB" >/dev/null 2>&1 || true
    docker run -d --name "$WEB" --network "$NET" -p "$PORT:80" --add-host=host.docker.internal:host-gateway \
      "${db_env[@]}" "${mounts[@]}" "$WP_IMAGE" >/dev/null
  fi

  echo "Waiting for WordPress and the database..."
  local ready=0
  for _ in $(seq 1 90); do
    if wp db check >/dev/null 2>&1; then ready=1; break; fi
    sleep 2
  done
  if [ "$ready" != 1 ]; then
    echo "WordPress did not become ready" >&2
    docker logs --tail 40 "$WEB" >&2 || true
    exit 1
  fi

  if ! wp core is-installed >/dev/null 2>&1; then
    wp core install --url="http://localhost:$PORT" --title="Orchly plugin tests" \
      --admin_user=admin --admin_password=admin --admin_email=admin@example.com --skip-email >/dev/null
    wp rewrite structure '/%postname%/' >/dev/null
  fi

  for plugin in "${SEO_PLUGINS[@]}"; do
    wp plugin is-installed "$plugin" >/dev/null 2>&1 || install_plugin "$plugin" >/dev/null
  done
  for plugin in "${TEST_PLUGINS[@]}"; do
    wp plugin is-installed "$plugin" >/dev/null 2>&1 || install_plugin "$plugin" >/dev/null 2>&1 \
      || echo "Could not install $plugin on this PHP or WordPress version; tests that need it are skipped." >&2
  done
  wp plugin activate orchly >/dev/null
  echo "WordPress is ready at http://localhost:$PORT (admin / admin)."
}

down() {
  docker rm -f "$WEB" "$DB" >/dev/null 2>&1 || true
  docker volume rm "$PREFIX-html" "$PREFIX-db" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  echo "Removed the Orchly WordPress test stack."
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  wp) shift; wp "$@" ;;
  *)
    echo "Usage: $0 up | down | wp <wp-cli arguments>" >&2
    exit 1
    ;;
esac
