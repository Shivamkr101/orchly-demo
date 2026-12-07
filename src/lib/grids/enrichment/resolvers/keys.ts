/**
 * The keys of the resolvers that exist, without their implementations.
 *
 * Column validation only needs to know that a metric's resolver is real. Importing the resolvers
 * themselves for that dragged their server-only dependencies (Tinybird, Redis, next/server) into
 * every client bundle that renders a table. index.ts checks this list against the real resolvers.
 */
export const RESOLVER_KEYS = ['dfs.keyword_overview'] as const;

export const hasResolver = (key: string | null | undefined): boolean =>
  !!key && (RESOLVER_KEYS as readonly string[]).includes(key);
