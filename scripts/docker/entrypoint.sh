#!/bin/sh
# Container start for the Orchly image: apply the ClickHouse schema, then run the Next.js server.
# The migration is idempotent and exits non-zero when it cannot connect or a change needs a person
# (docs/platform/analytics.md); the container then stops instead of serving on a stale schema.
set -eu

if [ -n "${CLICKHOUSE_URL:-}" ]; then
  echo "orchly: applying the ClickHouse schema"
  if ! node /app/migrate-clickhouse.mjs; then
    echo "orchly: the ClickHouse schema migration failed; the server was not started." >&2
    echo "orchly: check CLICKHOUSE_URL, CLICKHOUSE_USER and CLICKHOUSE_PASSWORD, and that ClickHouse is up." >&2
    exit 1
  fi
else
  echo "orchly: CLICKHOUSE_URL is not set; analytics use Tinybird (TINYBIRD_* variables)"
fi

exec node /app/server.js "$@"
