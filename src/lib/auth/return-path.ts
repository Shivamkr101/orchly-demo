import { safeRedirectPath } from '@/lib/security/safe-redirect';

/*
 * Where to go after signing in with Google. The OAuth round trip happens in this tab, so the path is
 * kept in sessionStorage rather than threaded through Google's state. Email sign-up carries it in the
 * confirmation link instead (signUp's `next`), since that link may open anywhere.
 */
const KEY = 'orchly_return_path';

export function rememberReturnPath(path: string | null | undefined): void {
  const safe = safeRedirectPath(path, '');
  try {
    if (safe) sessionStorage.setItem(KEY, safe);
    else sessionStorage.removeItem(KEY);
  } catch { /* storage disabled: the user lands on the home page instead */ }
}

/** The remembered path, once; '/' when there is none. */
export function takeReturnPath(): string {
  try {
    const path = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return safeRedirectPath(path);
  } catch {
    return '/';
  }
}
