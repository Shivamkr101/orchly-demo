'use client';

import { useAuthStore } from '@/stores/auth-store';
import { useSimpleWorkspaceSlug } from '@/hooks/useSimpleWorkspaceSlug';
import { PageLoader } from '@/components/ui/loading';
import { useHomeSummary } from './home/use-home-summary';
import { HomeStats, type HomeStat } from './home/HomeStats';
import { homeCardsSlot, homeHeroSlot } from './home/slots';

/** The name a person gave at sign-up, first word only, with its first letter capitalised. */
function firstName(meta: Record<string, unknown> | undefined): string {
  const full = meta?.full_name ?? meta?.name;
  const first = typeof full === 'string' ? full.trim().split(/\s+/)[0] : '';
  return first ? first[0].toUpperCase() + first.slice(1) : '';
}

/** Tops Home where no ask box does (the community edition), so the page opens on something. */
function Greeting({ firstName }: { firstName: string }) {
  return (
    <div className="pt-10">
      <h1 className="heading-page text-foreground">
        {firstName ? `Hello, ${firstName}` : 'Hello'} <span aria-hidden>👋</span>
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">Here is your latest AI visibility and SEO trend</p>
    </div>
  );
}

/**
 * Home: the assistant's ask box when present, or a greeting, the numbers strip, then any cards paid features add.
 * Sections are separated by space alone, so the gap between them is deliberately large.
 */
export function HomePage() {
  const user = useAuthStore((s) => s.user);
  const authLoading = useAuthStore((s) => s.loading);
  const { workspaceSlug } = useSimpleWorkspaceSlug();
  // Null only on a first visit to this workspace; a return visit renders the last result at once.
  const { data: dashboardData, range, setRange, refreshing, prefetchRanges } = useHomeSummary(workspaceSlug);
  const loading = !dashboardData;

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <PageLoader message="Loading..." />
      </div>
    );
  }
  if (!user) return null;

  const aiTrafficOn = dashboardData?.aiTraffic?.configured === true;
  const aiTrafficTotals = dashboardData?.aiTraffic?.data?.totals;
  const organic = dashboardData?.organic;

  return (
    <div className="flex-1 bg-background p-8">
      {/* Capped so the stats and the ask box share one measure on wide screens. */}
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-10">
        {homeHeroSlot.filled() ? (
          <div className="pt-10">
            <homeHeroSlot.Render />
          </div>
        ) : (
          <Greeting firstName={firstName(user.user_metadata)} />
        )}

        {/* A null value means the source is not connected: the cell offers to connect it. */}
        <HomeStats
          loading={loading}
          refreshing={refreshing}
          range={range}
          onRangeChange={setRange}
          onRangeMenuOpen={prefetchRanges}
          stats={([
            {
              label: 'AI visibility',
              hint: 'How often AI assistants mention your brand when they answer the prompts you track, across every engine you track.',
              // No answers collected is "not measured", not 0%.
              value: dashboardData?.ai?.hasAnswers ? `${dashboardData.ai.visibility}%` : null,
              pending: dashboardData?.ai?.hasPrompts ? 'No answers yet' : undefined,
              change: dashboardData?.ai?.visibilityChange,
              href: dashboardData?.ai?.hasPrompts
                ? `/${workspaceSlug}/ai-visibility/overview`
                : `/${workspaceSlug}/ai-visibility/settings`,
            },
            {
              // Only visits that arrived from an AI assistant; the tracker drops every other human visit.
              label: 'AI referral traffic',
              hint: 'People who reached your site from an AI assistant such as ChatGPT or Perplexity. Visits from anywhere else are not counted here.',
              value: aiTrafficOn ? (aiTrafficTotals?.humanVisits ?? 0).toLocaleString() : null,
              change: aiTrafficTotals?.humanChange,
              href: aiTrafficOn ? `/${workspaceSlug}/ai-traffic/analytics` : `/${workspaceSlug}/ai-traffic/settings`,
            },
            {
              label: 'AI bot visits',
              hint: 'Requests to your site from AI bots: training crawlers, search indexers, and assistants fetching a page to answer with it.',
              value: aiTrafficOn ? (aiTrafficTotals?.botVisits ?? 0).toLocaleString() : null,
              change: aiTrafficTotals?.botChange,
              href: aiTrafficOn ? `/${workspaceSlug}/ai-traffic/analytics` : `/${workspaceSlug}/ai-traffic/settings`,
            },
            {
              label: 'Organic impressions',
              hint: 'Times one of your pages appeared in Google results, from Search Console. Search Console reports two days behind, so the window ends there.',
              value: organic ? (organic.impressions ?? 0).toLocaleString() : null,
              change: organic?.impressionsChange,
              href: organic ? `/${workspaceSlug}/organic/dashboard` : `/${workspaceSlug}/settings/integrations`,
            },
            {
              label: 'Organic clicks',
              hint: 'Clicks from Google results through to your site, from Search Console. Search Console reports two days behind, so the window ends there.',
              value: organic ? (organic.clicks ?? 0).toLocaleString() : null,
              change: organic?.clicksChange,
              href: organic ? `/${workspaceSlug}/organic/dashboard` : `/${workspaceSlug}/settings/integrations`,
            },
          ] satisfies HomeStat[])}
        />

        <homeCardsSlot.Render workspaceSlug={workspaceSlug ?? null} summary={dashboardData ?? null} />
      </div>
    </div>
  );
}
