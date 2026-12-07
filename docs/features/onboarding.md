# Onboarding

Takes a new signup from an empty account to a tracked brand in one wizard: connect Search Console (or type a website), pick market and language, choose topics and prompts from prompt discovery, and choose competitors. Paid editions can add steps through the same registry. Behind it, Orchly fills the Brand Brain from the website, starts the first ChatGPT answers straight away, sets up Perception, and backfills Search Console.

## Where it lives

- UI: a popup over the app, `src/components/onboarding/` (`StepWizardPopup.tsx`, `OnboardingGuard.tsx`, `community-steps.tsx`, `registry.ts`, `step-order.ts`, `useWizardState.ts`, `steps/`, `actions/`). `OnboardingGuard` is mounted once in the root layout and shows the wizard when `organizations.ai_onboarding_complete` is not true.
- API: `/api/onboarding/scrape` (homepage text), `/api/onboarding/topics` (save topics and prompts, kick off tracking), `/api/onboarding/competitors` (save competitors). The wizard also calls `/api/ai-visibility/discovery`, `/api/ai-visibility/topics/generate`, `/api/brain/setup`, `/api/organic/gsc/backfill`.
- Signup: `handle_new_user` trigger on `auth.users` (`on_auth_user_created`), plus `create_profile_on_signup` and `trigger_create_email_preference`.

## How it works

1. **Signup creates the workspace.** `handle_new_user` inserts the organization, the owner's `organization_members` row, a first workspace, the `workspace_members` row and an empty `brand_profiles` row, in the database, before the app loads. It runs only once `create_profile_on_signup` has made the `profiles` row. A user with a pending invitation (or already an active member somewhere) gets no org of their own; accepting the invitation joins them.
2. **Steps and resume.** Steps are identified by key everywhere. The community steps, in order, are `brand_website`, `market_language`, `topics`, `competitors` (`community-steps.tsx`). Paid editions register more steps through `onboardingSteps` (`registry.ts`); `step-order.ts` places registered steps by key. Each step carries its copy, component, `canContinue`, `continueLabel` and `onContinue`, which saves the step and calls `completeStep(key)`: that runs the `afterStep` hooks, saves progress, and shows the next registered step or, after the last one, finishes onboarding. Progress is saved in `organizations.onboarding_state` (jsonb: form fields, discovery run, selections, cached scrape, and `onboarding_current_step_key`, the last completed step) and `onboarding_current_step`, which keeps its old numbering (`LEGACY_STEP_ORDER`) in both editions. Resume continues after the saved key, or after the legacy number mapped through that order, skipping steps this edition does not have (`load-saved-state.ts`, `actions/persistence.ts`).
3. **Brand.** GSC first: connect Search Console, list verified sites, pick one (`src/components/onboarding/actions/gsc.ts` turns `sc-domain:example.com` into a host), which also starts the GSC backfill. Or enter a website. Saving the brand calls `/api/brain/setup`, which sends `brain/setup` (Brand Brain fills from the site in the background; onboarding never waits for it).
4. **Market and Language.**
5. **Topics and Prompts.** Prompt discovery with onboarding defaults (see `docs/features/prompt-discovery.md`), with the brand passed in because none is stored yet. The fast topic generator runs beside it only to propose competitors. Every generated prompt starts selected, capped at the plan's prompt limit.
6. **Save topics.** `/api/onboarding/topics` replaces the workspace's `ai_topics` and prompts, upserts the own brand (`upsert_workspace_brand`), then:
   - sends one `ai-visibility/execute-single-v2` per prompt on ChatGPT so first results appear within minutes;
   - sends `perception/setup` with `waitForBrain: true` (id `perception-setup-{workspace}`, same as the scheduler's).
7. **Competitors.** `/api/onboarding/competitors` writes `ai_competitors` and `workspace_brands`, then runs the `onCompetitorsSaved` hooks (`src/lib/onboarding/hooks.ts`), where paid features start their own setup. In the community edition this is the last step: continuing finishes onboarding.
8. **Finishing.** `completeOnboarding` (`actions/complete.ts`) is the one write for every path: it sets `ai_onboarding_complete = true` with the org fields the answers settle (`company_name`, `company_url`, `sitemap_url`, `name`), refreshes the cached flag and opens the workspace.

## Data

- `organizations`: `onboarding_state`, `onboarding_current_step`, `onboarding_updated_at`, `ai_onboarding_complete`.
- Written during the wizard: `brand_profiles`, `ai_topics`, `ai_prompts`, `ai_competitors`, `workspace_brands`, `connections`, `gsc_site_configs`.
- Created at signup: `organizations`, `organization_members`, `workspaces`, `workspace_members`, `brand_profiles`, `profiles`, `email_preferences`.

## Background jobs

Started by onboarding, documented with their features: `brain-setup`, `ai-visibility-single-executor-v2`, `perception-setup`, `gsc-backfill`.

## External services / models

Google Search Console (site list), web-data layer (homepage scrape), prompt discovery models.

## Things to check

```sql
-- Signups whose workspace was not created by the trigger (healthy: none)
select o.id from organizations o left join workspaces w on w.organization_id = o.id where w.id is null;
-- Where new orgs stop in the wizard (last 30 days)
select onboarding_current_step, ai_onboarding_complete, count(*) from organizations
where created_at > now() - interval '30 days' group by 1,2 order by 1;
-- Onboarded workspaces with no execution yet
select w.id from workspaces w join organizations o on o.id = w.organization_id
where o.ai_onboarding_complete and not exists (select 1 from ai_prompt_executions e where e.workspace_id = w.id);
```

## Gotchas and decisions

- Workspace creation is in the database trigger so a user is never signed in without a workspace; failures are logged (`RAISE WARNING`) rather than blocking signup.
- The wizard's fallback (`ensureWorkspace` in `src/components/onboarding/actions/workspace.ts`) checks once for a workspace and, if there is none, creates the organization and workspace from the browser under RLS (the organization and workspace insert policies allow it). It does not wait or retry: `handle_new_user` runs inside the signup transaction, so a workspace that is missing when the person has a session will not appear later. The one known cause is the trigger bailing out when the profile row is not there yet. It creates the workspace through `createWorkspaceAsAdmin` (`src/lib/workspace/create.ts`), the same helper as the Add workspace dialog, under the person's own session: the insert triggers read `auth.uid()` for `created_by` and the plan's website limit, so a service-role insert would skip both. In practice no signup needs it, so it stays a defensive path rather than a new SQL function.
- Resume is by step key, never by position, so reordering steps does not strand saved state.
- The first-results dispatch uses id `prompt-{prompt}-chatgpt-{day}-a0`, the orchestrator's key for a first attempt, so Inngest collapses the two if both fire. Keep them in step if the orchestrator's key changes.
- Topics are replaced wholesale on save, so re-running the topics step does not pile up duplicate topics.

## Key files

- `src/components/onboarding/community-steps.tsx`, `src/components/onboarding/registry.ts`, `src/components/onboarding/step-order.ts`, `src/components/onboarding/useWizardState.ts`, `src/components/onboarding/OnboardingGuard.tsx`
- `src/components/onboarding/actions/workspace.ts`, `src/components/onboarding/actions/topics.ts`, `src/components/onboarding/actions/continue.ts`, `src/components/onboarding/actions/complete.ts`
- `src/lib/onboarding/hooks.ts`
- `src/app/api/onboarding/topics/route.ts`, `src/app/api/onboarding/competitors/route.ts`
- `supabase/migrations/20260929000001_baseline_platform_objects.sql` (auth triggers)
