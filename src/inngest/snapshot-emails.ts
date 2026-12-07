/**
 * Performance snapshot emails: weekly (Mondays 9 AM UTC, paid subscribers, last 7 days vs the 7
 * before) and daily for trials (9 AM UTC, no-plan orgs under 14 days old, yesterday vs the day
 * before). Both use src/emails/snapshot.tsx and fan out one 'snapshot-email/send' event per org,
 * so a single failure retries on its own and blocks no other send.
 */

import { inngest } from './client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { getResend } from '@/lib/resend';
import { renderSnapshotEmail, type SnapshotEmailProps } from '@/emails/snapshot';
import { getWorkspaceAnalytics } from '@/lib/ai-visibility/tinybird-analytics';
import { utcDay } from '@/lib/dates/utc';
import { log } from '@/lib/log';
import { isCloud } from '@/lib/edition';

// Platform display-name mapping
const PLATFORM_LABELS: Record<string, string> = {
  chatgpt: 'ChatGPT',
  gpt4: 'ChatGPT',
  'gpt-4': 'ChatGPT',
  perplexity: 'Perplexity',
  google_ai_mode: 'Google AI Mode',
  google_ai_overview: 'Google AI Overview',
  gemini: 'Gemini',
  claude: 'Claude',
  copilot: 'Copilot',
  meta_ai: 'Meta AI',
};

function platformLabel(model: string): string {
  return PLATFORM_LABELS[model.toLowerCase()] ?? model;
}

// Period helpers

interface Period {
  start: string; // ISO date string  "2025-01-01"
  end: string;   // ISO date string  "2025-01-31"
  label: string; // Human-readable   "January 2025"
}

/** Returns the last 7 days (ending yesterday) + the 7 days before it (for comparison). */
function getWeeklyPeriods(): { current: Period; previous: Period } {
  const now = new Date();

  const end = new Date(now); end.setDate(end.getDate() - 1);         // yesterday
  const start = new Date(end); start.setDate(start.getDate() - 6);   // 7-day window
  const pEnd = new Date(start); pEnd.setDate(pEnd.getDate() - 1);
  const pStart = new Date(pEnd); pStart.setDate(pStart.getDate() - 6);

  const sameMonth = start.getMonth() === end.getMonth();
  const label = sameMonth
    ? `${start.toLocaleString('en-US', { month: 'short', day: 'numeric' })}–${end.toLocaleString('en-US', { day: 'numeric', year: 'numeric' })}`
    : `${start.toLocaleString('en-US', { month: 'short', day: 'numeric' })} – ${end.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;

  return {
    current: { start: toDateStr(start), end: toDateStr(end), label },
    previous: { start: toDateStr(pStart), end: toDateStr(pEnd), label: '' },
  };
}

/** Returns yesterday + day before (for comparison). */
function getDailyPeriods(): { current: Period; previous: Period } {
  const now = new Date();

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);

  const dayBefore = new Date(now);
  dayBefore.setDate(dayBefore.getDate() - 2);

  const label = yesterday.toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

  return {
    current: { start: toDateStr(yesterday), end: toDateStr(yesterday), label },
    previous: { start: toDateStr(dayBefore), end: toDateStr(dayBefore), label: '' },
  };
}

function toDateStr(d: Date): string {
  return utcDay(d); // "YYYY-MM-DD"
}

function avg(arr: number[]): number {
  if (!arr.length) return 0;
  return arr.reduce((s, n) => s + n, 0) / arr.length;
}

// Data fetcher

type SnapshotData = Omit<SnapshotEmailProps, 'firstName' | 'brandName' | 'periodLabel' | 'periodType'>

async function fetchSnapshotData(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  workspaceId: string,
  current: Period,
  previous: Period,
): Promise<SnapshotData> {

  const { data: brandProfileData } = await supabase
    .from('brand_profiles')
    .select('brand_name, brand_url')
    .eq('workspace_id', workspaceId)
    .single();

  const primaryBrandName = brandProfileData?.brand_name;
  const primaryBrandDomain = brandProfileData?.brand_url;

  // The own brand's id identifies the primary brand in Tinybird's detected-brand rows.
  const { data: ownBrandRow } = await supabase
    .from('workspace_brands')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('kind', 'own')
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();

  const ownBrandId: string | null = (ownBrandRow as any)?.id ?? null;

  // Overview, per-platform scores, competitors and cited sources all come from the Tinybird bundle.
  const [{ bundle: curBundle }, { bundle: prevBundle }] = await Promise.all([
    getWorkspaceAnalytics(supabase, workspaceId, current.start, current.end),
    getWorkspaceAnalytics(supabase, workspaceId, previous.start, previous.end),
  ]);

  const visibilityScore = Number(curBundle.overall?.visibility_score) || 0;
  const prevVis         = Number(prevBundle.overall?.visibility_score) || 0;

  // Sentiment, share-of-voice, and the per-platform breakdown all come straight from the Tinybird
  // bundle — the same pipes the dashboard uses — so the email matches the app exactly. No Postgres
  // ai_prompt_executions reads needed.
  const sentiment = Number(curBundle.overall?.avg_sentiment) || 0;
  const prevSent = Number(prevBundle.overall?.avg_sentiment) || 0;

  const shareOfVoice = Number(curBundle.overall?.share_of_voice) || 0;
  const prevSoV = Number(prevBundle.overall?.share_of_voice) || 0;

  const prevByModel: Record<string, any> = (prevBundle.byModel || {}) as Record<string, any>;
  const platforms = Object.values((curBundle.byModel || {}) as Record<string, any>)
    .map((m: any) => {
      const score = Math.round(Number(m.avgVisibilityScore) || 0);
      const prev = prevByModel[m.model];
      return {
        name: platformLabel(m.model),
        score,
        change: prev ? score - Math.round(Number(prev.avgVisibilityScore) || 0) : null,
      };
    })
    .sort((a, b) => b.score - a.score);

  const competitors = (curBundle.competitors || [])
    .filter((c: any) => !c.isPrimaryBrand)
    .map((c: any) => ({
      name: c.competitorName,
      visibility: Number(c.avgVisibilityScore) || 0,
      shareOfVoice: Number(c.shareOfVoice) || 0,
      sentiment: Number(c.avgSentiment) || 0,
    }))
    .sort((a: any, b: any) => b.visibility - a.visibility)
    .slice(0, 5);

  const citations = (curBundle.topDomains || [])
    .map((d: any) => ({ domain: d.domain, citationRate: Number(d.usedPercentage) || 0 }))
    .sort((a: any, b: any) => b.citationRate - a.citationRate)
    .slice(0, 5);

  // Agent runs completed in the period.
  const { data: agentRuns } = await supabase
    .from('agent_threads')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('status', 'done')
    .gte('completed_at', `${current.start}T00:00:00`)
    .lte('completed_at', `${current.end}T23:59:59`);

  const agentRunsCompleted = (agentRuns ?? []).length;

  return {
    visibilityScore,
    visibilityChange: prevVis ? visibilityScore - prevVis : null,
    sentiment,
    sentimentChange: prevSent ? sentiment - prevSent : null,
    shareOfVoice,
    shareOfVoiceChange: prevSoV ? shareOfVoice - prevSoV : null,
    platforms,
    competitors,
    citations,
    agentRunsCompleted,
  };
}

function groupByModel(rows: any[]): Record<string, any[]> {
  return rows.reduce((acc: Record<string, any[]>, row: any) => {
    const m = row.model ?? 'unknown';
    if (!acc[m]) acc[m] = [];
    acc[m].push(row);
    return acc;
  }, {});
}

// Shared send helper

async function sendSnapshot(opts: {
  email: string;
  firstName: string;
  brandName: string;
  period: Period;
  periodType: 'daily' | 'weekly';
  workspaceId: string;
  supabase: ReturnType<typeof getSupabaseAdmin>;
}) {
  const { email, firstName, brandName, period, periodType, workspaceId, supabase } = opts;

  const { data: shouldSend, error: prefError } = await supabase
    .rpc('should_send_snapshot_email', {
      p_email: email,
      // The weekly report reuses the 'monthly' preference column (it's the "full report" toggle),
      // so existing unsubscribes carry over. Daily teaser uses its own 'daily' column.
      p_email_type: periodType === 'daily' ? 'daily' : 'monthly',
    });

  if (prefError) {
    void log.error(`Error checking preferences for workspace ${workspaceId}`, prefError);
    // Unknown preferences mean no email: sending to someone who unsubscribed is worse than a skip.
    return;
  }

  if (shouldSend === false) {
    log.info(`Skipping a recipient of workspace ${workspaceId} - unsubscribed or disabled ${periodType} emails`);
    return;
  }

  let unsubscribeToken: string | null = null;
  const { data: emailPref } = await supabase
    .from('email_preferences')
    .select('unsubscribe_token')
    .eq('email', email)
    .single();

  if (emailPref?.unsubscribe_token) {
    unsubscribeToken = emailPref.unsubscribe_token;
  } else {
    // A trigger normally creates the token with the row; this covers an address with no row yet.
    const { data: tokenData, error: tokenError } = await supabase
      .rpc('generate_unsubscribe_token');

    if (tokenError) {
      void log.error(`Error generating an unsubscribe token for workspace ${workspaceId}`, tokenError);
    }

    const { data: newPref } = await supabase
      .from('email_preferences')
      .upsert({
        email,
        snapshot_emails_enabled: true,
        daily_snapshot_enabled: true,
        monthly_snapshot_enabled: true,
        unsubscribe_token: tokenData || null,
      }, {
        onConflict: 'email',
      })
      .select('unsubscribe_token')
      .single();

    unsubscribeToken = newPref?.unsubscribe_token || null;
  }

  const prev = periodType === 'weekly'
    ? getWeeklyPeriods().previous
    : getDailyPeriods().previous;

  const data = await fetchSnapshotData(supabase, workspaceId, period, prev);

  const html = await renderSnapshotEmail({
    ...data,
    firstName,
    brandName,
    periodLabel: period.label,
    periodType,
    unsubscribeToken, // Pass token to email template
  });

  const resend = getResend();
  const subject = periodType === 'weekly'
    ? `${brandName} — your AI & SEO report (${period.label})`
    : `How ${brandName} showed up in AI searches yesterday`;

  /*
   * The idempotency key is what makes retrying this safe. Each org is now its own run and a failure
   * retries it, so a send that reached Resend but lost its response must not become a second email.
   * Resend holds the key for 24 hours, longer than any retry of one period's send.
   */
  const { error: sendError } = await resend.emails.send(
    {
      from: 'Orchly.ai <hello@updates.orchly.ai>',
      to: email,
      subject,
      html,
    },
    { idempotencyKey: `snapshot-${periodType}-${workspaceId}-${period.start}-${email}`.slice(0, 256) },
  );
  // Resend reports failure in the result rather than throwing. Thrown here so Inngest retries it
  // instead of the email silently never going.
  if (sendError) throw new Error(`Resend rejected the ${periodType} snapshot: ${sendError.message}`);

  log.info(`Sent ${periodType} snapshot for workspace ${workspaceId}`);
}

// Fan-out: the crons pick recipients, snapshotEmailSend sends one. Each org is its own event and
// run, so a failed send retries that org alone and shows up as a failed run if it keeps failing,
// rather than being caught and logged inside a run that always "succeeds".

type SnapshotEmailEvent =
  | {
      kind: 'weekly';
      orgId: string;
      orgName: string | null;
      email: string;
      userId: string | null;
      workspaceId: string;
      period: Period;
    }
  | {
      kind: 'daily';
      orgId: string;
      orgName: string | null;
      createdBy: string | null;
      period: Period;
    };

/** Events per sendEvent call; keeps each payload well under Inngest's request size limit. */
const FAN_OUT_CHUNK = 500;

async function fanOut(
  step: { sendEvent: (id: string, events: any[]) => Promise<unknown> },
  events: SnapshotEmailEvent[],
) {
  for (let i = 0; i < events.length; i += FAN_OUT_CHUNK) {
    await step.sendEvent(
      `fan-out-${i}`,
      events.slice(i, i + FAN_OUT_CHUNK).map((data) => ({
        name: 'snapshot-email/send',
        data,
        // One email per org per period, however often the cron or this step is retried.
        id: `snapshot-${data.kind}-${data.orgId}-${data.period.start}`,
      })),
    );
  }
}

// 1. Weekly snapshot — paid users (every Monday at 9 AM UTC)

export const weeklySnapshotEmailer = inngest.createFunction(
  {
    id: 'weekly-snapshot-emailer',
    name: 'Weekly Snapshot Emailer',
    concurrency: { limit: 1 },
  },
  { cron: '0 9 * * 1' },
  async ({ step, logger }) => {
    const supabase = getSupabaseAdmin();
    const { current } = getWeeklyPeriods();

    // An install without an email key has no way to send them.
    if (!process.env.RESEND_API_KEY) return { queued: 0, period: current.label, skipped: 'no-email-provider' };

    const events = await step.run('find-recipients', () =>
      isCloud ? paidSubscribers(supabase, current) : organizationOwners(supabase, current),
    );

    logger?.info(`[WeeklySnapshot] Queuing ${events.length} orgs`);
    await fanOut(step, events);
    return { queued: events.length, period: current.label };
  },
);

/** The first workspace with tracking live: an org's demo or outreach workspaces would report someone else's brand. */
function liveWorkspace(workspaces: unknown): { id: string } | undefined {
  const list = (Array.isArray(workspaces) ? workspaces : [workspaces]) as ({ id: string; tracking_mode: string } | null)[];
  return list.find((w) => w?.tracking_mode === 'live') ?? undefined;
}

/** Orchly Cloud: each active subscription's checkout email. */
async function paidSubscribers(supabase: ReturnType<typeof getSupabaseAdmin>, current: SnapshotEmailEvent['period']) {
  const { data: subs, error } = await supabase
    .from('organization_subscriptions')
    .select('org_id, checkout_email, user_id, organizations!org_id ( name ), workspaces!inner ( id, tracking_mode )')
    .eq('status', 'active')
    .not('checkout_email', 'is', null);
  if (error) throw new Error(`Failed to fetch paid subscribers: ${error.message}`);

  const out: SnapshotEmailEvent[] = [];
  for (const sub of subs ?? []) {
    const workspace = liveWorkspace(sub.workspaces);
    if (!workspace || !sub.checkout_email) continue;
    out.push({
      kind: 'weekly',
      orgId: sub.org_id,
      orgName: sub.organizations?.name ?? null,
      email: sub.checkout_email,
      userId: sub.user_id ?? null,
      workspaceId: workspace.id,
      period: current,
    });
  }
  return out;
}

/** A self-hosted install has no subscriptions: each organization's owner gets the report. */
async function organizationOwners(supabase: ReturnType<typeof getSupabaseAdmin>, current: SnapshotEmailEvent['period']) {
  const { data: orgs, error } = await supabase
    .from('organizations')
    .select('id, name, created_by, workspaces!inner ( id, tracking_mode )');
  if (error) throw new Error(`Failed to fetch organizations: ${error.message}`);

  const owners = [...new Set((orgs ?? []).map((o) => o.created_by).filter((id): id is string => !!id))];
  const { data: profiles, error: profileError } = owners.length
    ? await supabase.from('profiles').select('id, email').in('id', owners)
    : { data: [], error: null };
  if (profileError) throw new Error(`Failed to fetch owners: ${profileError.message}`);
  const emailOf = new Map((profiles ?? []).map((p) => [p.id, p.email]));

  const out: SnapshotEmailEvent[] = [];
  for (const org of orgs ?? []) {
    const workspace = liveWorkspace(org.workspaces);
    const email = org.created_by ? emailOf.get(org.created_by) : undefined;
    if (!workspace || !email) continue;
    out.push({ kind: 'weekly', orgId: org.id, orgName: org.name, email, userId: org.created_by, workspaceId: workspace.id, period: current });
  }
  return out;
}

// 2. Daily snapshot — orgs with NO subscription, created within last 14 days
//    (signed up but haven't subscribed to any plan yet)

export const dailyTrialSnapshotEmailer = inngest.createFunction(
  {
    id: 'daily-trial-snapshot-emailer',
    name: 'Daily Snapshot Emailer (Free / No Plan)',
    concurrency: { limit: 1 },
  },
  { cron: '0 9 * * *' },
  async ({ step, logger }) => {
    const supabase = getSupabaseAdmin();
    const { current } = getDailyPeriods();

    const events = await step.run('find-recipients', async () => {
      const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();

      const { data: recentOrgs, error: orgError } = await supabase
        .from('organizations')
        .select('id, name, created_by, created_at')
        .gte('created_at', fourteenDaysAgo);

      if (orgError) throw new Error(`Failed to fetch recent orgs: ${orgError.message}`);
      if (!recentOrgs?.length) return [];

      // Orgs with an active or trialing subscription get the weekly email instead.
      const { data: activeSubs, error: subsError } = await supabase
        .from('organization_subscriptions')
        .select('org_id')
        .in('status', ['active', 'trialing'])
        .in('org_id', recentOrgs.map((o: any) => o.id));
      // Thrown: treating an unreadable table as "nobody subscribes" would email paying customers.
      if (subsError) throw new Error(`Failed to fetch subscriptions: ${subsError.message}`);

      const subscribedOrgIds = new Set((activeSubs ?? []).map((s: any) => s.org_id));
      return recentOrgs
        .filter((o: any) => !subscribedOrgIds.has(o.id))
        .map((o: any): SnapshotEmailEvent => ({
          kind: 'daily',
          orgId: o.id,
          orgName: o.name ?? null,
          createdBy: o.created_by ?? null,
          period: current,
        }));
    });

    logger?.info(`[DailySnapshot] Queuing ${events.length} orgs without a plan`);
    await fanOut(step, events);
    return { queued: events.length, date: current.label };
  },
);

// 3. One org's snapshot email

/**
 * Concurrency 1: email is not urgent, the crons fire at 09:00 alongside prompt tracking, and every
 * slot held here is one the five-slot account cannot spend on scrapes.
 */
export const snapshotEmailSend = inngest.createFunction(
  {
    id: 'snapshot-email-send',
    name: 'Snapshot Email (one org)',
    concurrency: { limit: 1 },
    retries: 3,
  },
  { event: 'snapshot-email/send' },
  async ({ event, step }) => {
    const data = event.data as SnapshotEmailEvent;
    const supabase = getSupabaseAdmin();

    return step.run('send', async () => {
      if (data.kind === 'weekly') {
        const { data: profile } = await supabase
          .from('profiles')
          .select('full_name')
          .eq('id', data.userId ?? '')
          .maybeSingle();

        const { data: brandProfile } = await supabase
          .from('brand_profiles')
          .select('brand_name')
          .eq('workspace_id', data.workspaceId)
          .maybeSingle();

        await sendSnapshot({
          email: data.email,
          firstName: (profile?.full_name ?? '').split(' ')[0] || 'there',
          brandName: brandProfile?.brand_name ?? data.orgName ?? 'Your brand',
          period: data.period,
          periodType: 'weekly',
          workspaceId: data.workspaceId,
          supabase,
        });
        return { sent: true, kind: data.kind, orgId: data.orgId };
      }

      // Daily emails go to the org's creator.
      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name, email')
        .eq('id', data.createdBy ?? '')
        .maybeSingle();

      if (!profile?.email) {
        log.warn(`No email for org creator ${data.createdBy}, skipping`);
        return { sent: false, reason: 'no-email', orgId: data.orgId };
      }

      const { data: workspaces } = await supabase
        .from('workspaces')
        .select('id')
        .eq('organization_id', data.orgId)
        .eq('tracking_mode', 'live')
        .limit(1);

      const workspace = workspaces?.[0];
      if (!workspace?.id) {
        log.warn(`No tracked workspace for org ${data.orgId}, skipping`);
        return { sent: false, reason: 'no-live-workspace', orgId: data.orgId };
      }

      const { data: brandProfile } = await supabase
        .from('brand_profiles')
        .select('brand_name')
        .eq('workspace_id', workspace.id)
        .maybeSingle();

      await sendSnapshot({
        email: profile.email,
        firstName: (profile.full_name ?? '').split(' ')[0] || 'there',
        brandName: brandProfile?.brand_name ?? data.orgName ?? 'Your brand',
        period: data.period,
        periodType: 'daily',
        workspaceId: workspace.id,
        supabase,
      });
      return { sent: true, kind: data.kind, orgId: data.orgId };
    });
  },
);
