# Perception

Shows how AI describes the brand, not just whether it names it. Once a week Orchly asks a generated set of perception prompts (evaluate, objections, head-to-head, best-for, fact questions) on the workspace's engines, extracts every statement AI makes about the brand and its competitors, groups them into attributes and objections, and checks factual claims against the Brand Brain. It is a tab inside AI Visibility with three views: **Reputation**, **Objections** and **Fact check**.

## Where it lives

- UI: `/[workspaceSlug]/ai-visibility/perception`, components in `src/components/ai-visibility/perception/` (`ReputationView.tsx`, `ObjectionsView.tsx`, `FactCheckView.tsx`, `PerceptionPromptsView.tsx`, `PerceptionSettings.tsx`). Old `?view=sentiment` and `attributes` links land on Reputation.
- API: `src/app/api/ai-visibility/perception/` (`overview`, `facts`, `evidence`, `groups`, `groups/[id]`, `groups/merge`, `terms/move`, `claims/override`, `prompts`, `prompts/[id]`, `prompts/regenerate`, `settings`, `run`, `answers/[id]`).
- Libraries: `src/lib/perception/` (`generate.ts`, `reconcile.ts`, `run.ts`, `extract.ts`, `grouping.ts`, `publish.ts`, `queries.ts`, `context.ts`).
- Jobs: `src/inngest/perception.ts`.

## How it works

1. **Setup.** `perception/setup` is sent by onboarding (`/api/onboarding/topics`, with `waitForBrain: true`), by the Run button (`/api/ai-visibility/perception/run`) and by the hourly scheduler for any live workspace with an own brand whose `perception_settings.generated_at` is still empty. With `waitForBrain` it waits up to 15 minutes for `brain/setup.completed` unless active Brand Brain facts already exist. A successful setup sends the week's `perception/run` straight away.
2. **Generate.** `generatePerceptionPrompts` writes `perception_prompts` by `type`:
   - `evaluate`: one templated prompt per brand (own plus featured competitors);
   - `objection`: 2 to 3 "why might a buyer not choose" prompts;
   - `head_to_head`: own brand vs the top 3 featured competitors;
   - `best_for`: one per key buying quality (also seeds a target attribute group);
   - `fact`: written from checkable Brand Brain facts.
   One model call writes category, qualities and free-text questions. Regeneration replaces automatic prompts and keeps the user's (`origin = 'user'`).
3. **Schedule.** `perception-schedule` runs hourly at :20. Each workspace has a `scan_day` in `perception_settings` (spread over the week); on or after that day (from 05:00 UTC) and if `last_run_week` is not this week, it sends `perception/run` with id `perception-run-{workspace}-{week}`.
4. **Plan.** `planRun` first reconciles prompts (`reconcile.ts`: add prompts for new competitors and facts, switch off prompts for removed ones), then upserts the week's ledger into `perception_answers` on (`prompt_id`, `platform`, `run_week`), ignoring duplicates, and fans out every row this week still `pending` or `failed` with fewer than 3 attempts. Platforms come from settings or a default order, always within the plan. A platform failing over 80% of at least 20 tracked scrapes in the last 24 h is skipped this run.
5. **Answer.** `perception/answer` per ledger row (event id `perception-answer-{id}`):
   - step `scrape`: `scrapeAnswer` buys one answer from Bright Data (or Claude via the Gateway); the body goes to the blob store. Never re-buys a row that has one.
   - step `analyse`: `analyseAnswer` runs one extraction call (`extract.ts`, `PERCEPTION_MODEL` = `google/gemini-3-flash`, low thinking) returning statements with verbatim quotes and verdicts against fact ids; anything unverifiable is dropped. User overrides in `perception_claim_overrides` win. Terms are grouped incrementally (`grouping.ts`, embedding cosine threshold 0.62, never re-clustered, user edits locked). Then `publish.ts` appends to Tinybird.
   - `onFailure` marks the answer failed.
6. **Read.** `queries.ts` builds each view from a few parallel pipe calls, cached under the workspace's `visibility` data version. Edits (rename, merge, move, override) bump it immediately.

### The three views

- **Reputation**: the brand's attributes and tone (`perception_brand_tone`, `perception_group_stats`), the market-rank grid from best-for prompts (`perception_market_rank`), and the **sentiment score**, which still comes from the daily tracked prompts through `/api/ai-visibility/sentiment/overview` (`sentiment_summary`, `sentiment_timeseries`, `sentiment_brand_breakdown` over `events_mentions.sentiment_score`). That is the one piece of the retired Sentiment widget still read.
- **Objections**: grouped negative statements and reasons not to choose the brand.
- **Fact check**: claims judged against Brand Brain facts (`perception_facts`, `perception_claims`, `perception_accuracy`).

## Data

- `perception_settings`: per workspace `enabled`, `scan_day`, `platforms`, `country`, `competitor_ids`, `generated_at`, `last_run_week`.
- `perception_prompts`: the prompt set (`type`, `origin`, `enabled`, `fact_id`, `subject_brand_id`, `rival_brand_id`).
- `perception_answers` (Postgres): weekly ledger, `status` `pending` / `scraped` / `done` / `failed` / `empty` (no answer, for example no AI Overview), `attempts`.
- `perception_terms`, `perception_groups`: term to group assignments (source of truth).
- `perception_claim_overrides`: the user's standing verdicts.
- Tinybird: `perception_answers`, `perception_statements`, `perception_verdicts`, `perception_citations`, `perception_term_map` (mirror of term groups).
- Endpoints: `perception_brand_tone`, `perception_group_stats`, `perception_market_rank`, `perception_claims`, `perception_facts`, `perception_accuracy`, `perception_sources`, `perception_statements_list`, `perception_prompt_stats`.
- Storage `ai-responses`: answer bodies.

## Background jobs

| Inngest id | Trigger | Concurrency |
|---|---|---|
| `perception-schedule` | cron `TZ=UTC 20 * * * *` | 1 |
| `perception-setup` | `perception/setup` | 3 global, 1 per workspace |
| `perception-run` | `perception/run` | 3 global, 1 per workspace |
| `perception-answer` | `perception/answer` | 5 global, 2 per workspace |

## External services / models

Bright Data (answers), AI Gateway: `google/gemini-3-flash` for generation and extraction, `text-embedding-3-small` for term grouping.

## Things to check

```sql
-- Last two weeks of answers by engine and status (healthy: mostly 'done', few 'failed')
select platform, status, count(*) from perception_answers
where created_at > now() - interval '14 days' group by 1,2 order by 1,2;
-- Live workspaces never set up (should be empty a few hours after signup)
select w.id from workspaces w join workspace_brands b on b.workspace_id = w.id and b.kind = 'own' and b.is_active
left join perception_settings s on s.workspace_id = w.id
where w.tracking_mode = 'live' and s.generated_at is null;
```

Rows stuck in `pending` for more than a week mean their `perception/answer` event never ran or was skipped for a broken platform.

## Gotchas and decisions

- The ledger's unique key (prompt, platform, week) is the cost guard: a re-sent run can never buy the same answer twice, and the scrape is its own memoised step so analysis retries do not re-buy.
- Perception answers are separate from tracked prompt executions; they do not appear in AI Visibility charts.
- Publish payloads are deterministic (statement ids from answer id and position) so retries dedupe.
- Grouping is incremental on purpose: the old nightly re-cluster made one group swallow 39 attributes and labels drift.
- Perplexity is not in the recent answer mix because its tracked scrapes mostly fail, so the broken-platform filter skips it.
- `scrapeAnswer` polls Bright Data inline (it does not use the executor's `step.sleep` pattern), so a slow answer holds a slot.

## Key files

- `src/inngest/perception.ts`
- `src/lib/perception/run.ts`, `src/lib/perception/generate.ts`, `src/lib/perception/reconcile.ts`
- `src/lib/perception/extract.ts`, `src/lib/perception/grouping.ts`, `src/lib/perception/publish.ts`, `src/lib/perception/queries.ts`
- `src/components/ai-visibility/perception/PerceptionTab.tsx`, `src/components/ai-visibility/perception/ReputationView.tsx`
- `src/app/api/ai-visibility/sentiment/overview/route.ts`
