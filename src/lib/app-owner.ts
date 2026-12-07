/**
 * Who runs Orchly itself: the people allowed into /admin and its API routes. SERVER ONLY: a
 * NEXT_PUBLIC_ list would be inlined into the browser bundle for every visitor to read, so the browser
 * asks GET /api/admin/me instead. Read per call, so a changed variable applies without a deploy.
 */

function parseEmails(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}

export function appOwnerEmails(env: Record<string, string | undefined> = process.env): string[] {
  const current = parseEmails(env.APP_OWNER_EMAILS);
  if (current.length) return current;
  /*
   * The legacy public name, honoured on the server only, so a deployment that still sets it keeps
   * admin access. Nothing in the browser reads it.
   */
  return parseEmails(env.NEXT_PUBLIC_APP_OWNER_EMAILS);
}

/** Whether this email belongs to an app owner. No list configured means nobody is. */
export const isAppOwner = (userEmail?: string | null): boolean => {
  if (!userEmail) return false;
  return appOwnerEmails().includes(userEmail.trim().toLowerCase());
};
