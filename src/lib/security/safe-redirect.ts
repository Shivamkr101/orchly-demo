/**
 * A post-auth redirect target taken from the query string, reduced to a same-origin path.
 * Only a path is accepted: absolute URLs, protocol-relative `//host`, backslash tricks (`/\host`,
 * which browsers treat as `//host`) and control characters (a tab or newline inside `/\t/host` is
 * stripped by the URL parser, leaving `//host`) all fall back. Shared by the sign-in page and the
 * email-confirmation route so the two cannot drift.
 */
export function safeRedirectPath(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || !raw.startsWith('/')) return fallback;
  if (raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return fallback;
  return raw;
}
