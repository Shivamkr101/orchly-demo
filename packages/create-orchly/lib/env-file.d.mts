/** The newest stable release tag in `git ls-remote --tags --refs` output, or null. */
export declare function latestRelease(lsRemote: string): string | null;
/** The image version of a release tag (v1.2.3 is 1.2.3), or null for any other ref. */
export declare function releaseVersion(ref: string | undefined): string | null;
export declare function generateSecrets(): Record<
  | 'CLICKHOUSE_PASSWORD'
  | 'UPSTASH_REDIS_REST_TOKEN'
  | 'INNGEST_EVENT_KEY'
  | 'INNGEST_SIGNING_KEY'
  | 'VISITOR_HASH_SECRET'
  | 'SECRETS_ENCRYPTION_KEY'
  | 'OAUTH_STATE_SECRET',
  string
>;
export declare function fillEnvFile(template: string, values: Record<string, string>): string;
/** Each check returns what is wrong with the value, or null. */
export declare function checkSupabaseUrl(raw: string): string | null;
export declare function checkAppUrl(raw: string): string | null;
export declare function checkDatabaseUrl(raw: string): string | null;
