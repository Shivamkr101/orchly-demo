/**
 * Checks on tenant-configured URLs the server sends secrets or messages to. `connections.config` is
 * whatever someone with the session typed, and two such URLs receive something worth stealing: a
 * Slack webhook (the agent's messages) and a Ghost site URL (a signed Admin API token). Both are
 * checked at send time, where the value is used, not only when saved.
 */

export class OutboundTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OutboundTargetError';
  }
}

/** Hosts Slack issues incoming webhooks on. */
const SLACK_WEBHOOK_HOSTS = new Set(['hooks.slack.com']);

/** A Slack incoming webhook URL, or an error: https, Slack's own webhook host, no credentials or port. */
export function assertSlackWebhookUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new OutboundTargetError('The Slack webhook URL is not a valid URL.');
  }
  if (u.protocol !== 'https:' || !SLACK_WEBHOOK_HOSTS.has(u.hostname.toLowerCase()) || u.port || u.username || u.password) {
    throw new OutboundTargetError('The Slack webhook URL must be an https://hooks.slack.com address. Reconnect Slack in Integrations.');
  }
  return u;
}

/**
 * A Ghost site URL to send the Admin API key to: https only, no credentials, trailing slash removed
 * (a site under a subdirectory keeps its path). Whether the host is public is checked by safeFetch
 * on every request, against the address it actually connects to.
 */
export function ghostSiteUrl(raw: unknown): string {
  const value = String(raw ?? '').trim();
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new OutboundTargetError('The Ghost site URL is not a valid URL.');
  }
  if (u.protocol !== 'https:') throw new OutboundTargetError('The Ghost site URL must start with https://.');
  if (u.username || u.password) throw new OutboundTargetError('The Ghost site URL must not contain a username or password.');
  if (u.search || u.hash) throw new OutboundTargetError('The Ghost site URL must not contain a query or fragment.');
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
}
