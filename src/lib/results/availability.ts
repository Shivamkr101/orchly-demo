/**
 * Whether this build keeps saved results. The Cloudflare Workers build has no DuckDB and no disk, so
 * it does not: large answers come back narrowed with a note, and the results tool and endpoints
 * are not offered. Inlined at build time from next.config.js.
 */
export const savedResultsAvailable = process.env.ORCHLY_SAVED_RESULTS !== 'off';
