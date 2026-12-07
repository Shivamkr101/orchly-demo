/**
 * Stands in for @duckdb/node-api in the Cloudflare Workers build (next.config.js), where native
 * addons cannot load. Importing it fails, which loadDuck() turns into "saved results unavailable".
 */
throw new Error('DuckDB is a native addon and does not run on Cloudflare Workers.');

export {};
