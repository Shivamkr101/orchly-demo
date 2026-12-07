/**
 * Finishing onboarding: the one write that marks an organization done, used by every path that
 * finishes it (the last step, and Orchly Cloud's resume checks).
 */
import type { useRouter } from 'next/navigation';
import type { TablesUpdate } from '@/types/database';
import { markOnboardingComplete } from '@/lib/onboarding-cache';
import { fetchFirstWorkspaceSlug, updateOrganization } from '../data';
import type { OnboardingData } from '../config';
import posthog from 'posthog-js';

type OrgFields = Omit<TablesUpdate<'organizations'>, 'ai_onboarding_complete'>;

/** The organization fields the wizard's answers settle, written again on completion. */
export function completionFields(
  data: OnboardingData,
  { userType, agencyName }: { userType: 'brand' | 'agency'; agencyName: string },
): OrgFields {
  const site = (data.companyUrl || '').trim().replace(/\/$/, '');
  const sitemapUrl = data.sitemapUrl || (site ? `${site.startsWith('http') ? site : `https://${site}`}/sitemap.xml` : null);
  const fields: OrgFields = {
    company_name: data.companyName,
    company_url: data.companyUrl,
    sitemap_url: sitemapUrl,
  };
  // The org is named after the brand (or the agency) rather than the signup default; never blank it.
  const name = (userType === 'agency' ? agencyName : data.companyName)?.trim();
  if (name) fields.name = name;
  return fields;
}

/**
 * Mark the organization's onboarding complete, refresh the cached flag (the guard closes the wizard
 * on the refreshed session) and open the workspace: `slug`, or the organization's first one.
 * Returns false, without navigating, when the write failed.
 */
export async function completeOnboarding({
  organizationId, userId, fields = {}, router, slug,
}: {
  organizationId: string;
  userId: string;
  fields?: OrgFields;
  router: ReturnType<typeof useRouter>;
  slug?: string | null;
}): Promise<boolean> {
  const { error } = await updateOrganization(organizationId, { ...fields, ai_onboarding_complete: true });
  if (error) {
    posthog.captureException(error, { source: 'onboarding-complete' });
    return false;
  }
  await markOnboardingComplete(userId);
  const target = slug ?? (await fetchFirstWorkspaceSlug(organizationId));
  router.push(target ? `/${target}` : '/');
  return true;
}
