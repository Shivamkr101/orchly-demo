/**
 * Where an account stands on two-factor sign-in, from Supabase's factor list and assurance levels.
 *
 *   off        no verified TOTP factor (unverified leftovers from an abandoned enrollment ignored)
 *   verified   a factor is enrolled and this session used it (aal2)
 *   step_up    a factor is enrolled but this session has not used it yet; admin routes refuse it
 */
export type TwoFactorState = 'off' | 'verified' | 'step_up';

export interface FactorLike {
  id: string;
  factor_type?: string;
  status?: string;
}

export function verifiedTotpFactors<T extends FactorLike>(factors: T[] | null | undefined): T[] {
  return (factors ?? []).filter((f) => (f.factor_type ?? 'totp') === 'totp' && f.status === 'verified');
}

export function twoFactorState(
  factors: FactorLike[] | null | undefined,
  aal: { currentLevel?: string | null; nextLevel?: string | null } | null | undefined,
): TwoFactorState {
  if (!verifiedTotpFactors(factors).length) return 'off';
  return aal?.currentLevel === 'aal2' ? 'verified' : 'step_up';
}

/** A 6-digit TOTP code, spaces tolerated. Null when it cannot be one. */
export function normaliseTotpCode(raw: string): string | null {
  const code = raw.replace(/\s+/g, '');
  return /^\d{6}$/.test(code) ? code : null;
}
