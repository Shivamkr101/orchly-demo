# Prompt Discovery

Suggests which prompts a brand should track. Instead of asking a model to invent questions, it gathers real questions people ask (Search Console and Bing queries, AI fan-out searches, Reddit threads, Google's People Also Ask), then writes prompts that match an exact mix the customer asks for: how many prompts, what share are branded, the intent split, topics and markets. One engine serves the Discover dialog in AI Visibility, onboarding and the public API.

## Where it lives

- UI: Discover dialog in AI Visibility (`src/components/ai-visibility/discovery/`: `DiscoveryDialog.tsx`, `DiscoveryAnalysis.tsx`, `PromptComposer.tsx`, `ImportCsvDialog.tsx`) and the onboarding Topics step (`src/components/onboarding/steps/TopicsStep.tsx`).
- API: `/api/ai-visibility/discovery` (POST; `stream: true` returns NDJSON progress lines; `maxDuration` 180 s). Saving chosen prompts: `/api/ai-visibility/prompts/batch`. Public API: `POST /prompts/research` in `src/lib/api/endpoints/ai-visibility.ts`.
- Library: `src/lib/prompt-discovery/` (`index.ts` `runDiscovery`, `context.ts`, `evidence.ts`, `generate.ts`, `plan.ts`, `text.ts`, `types.ts`).
- Saving: `src/lib/tracking/prompt-batch.ts` then `addPrompts` in `src/lib/tracking/prompts.ts`.

## How it works

1. **Rate limit.** The shared spend limiter (`src/lib/rate-limit/spend.ts`, kinds `prompt_research` and `prompt_topics`): full runs 10 per user per hour and 40 per workspace per day; topic-only suggestions 30 per user per hour and 150 per workspace per day. API-key calls only get the workspace window. Without Redis, or when it is down, each instance limits from memory: never unlimited.
2. **Brand context** (`context.ts`): one round of parallel reads, richest first: `brand_profiles.business_profile`, the brand description, Brand Brain facts, website text passed by onboarding, else name and domain. No AI.
3. **Round one evidence** (`evidence.ts`, the workspace's own data, each source optional and time-boxed):
   - `gsc`, `bing`: prompt-like queries from the Tinybird `discovery_search_questions` endpoint. If Search Console was connected minutes ago (onboarding), GSC is queried live with an RE2 regex that keeps only prompt-like queries.
   - `fanout`: searches AI engines ran for prompts already tracked (evidence to rewrite, never copied).
   - `reddit`: question threads social listening already collected.
4. **Topics** (`generate.ts`): given by the caller, or suggested from context plus questions, each with search phrases.
5. **Round two evidence**, per topic, for every workspace: Reddit threads via web search (`site:reddit.com`, through `getWebData` in `src/lib/web-data`). Paid editions add Google People Also Ask.
6. **Slots** (`plan.ts`): largest-remainder apportionment turns "20 prompts, 20% branded, 25/50/25 intent, 3 topics, 1 market" into exact slots, settled per market first then spread across topics so small shares do not round away.
7. **Write** (`generate.ts`): one `DISCOVERY_MODEL` (`anthropic/claude-sonnet-5`) call per market and topic, in parallel, each seeing its own topic's real questions first, with a spare per slot, and citing which real question each prompt came from.
8. **Check and balance** (`index.ts`): branding re-checked with the database's own-brand rule, near-duplicates dropped (`normPrompt`), slots filled preferring prompts backed by real questions.
9. **Nothing is saved** by discovery. The person picks prompts; `/api/ai-visibility/prompts/batch` saves them through `addPrompts` (plan limit, engine entitlement and topic creation apply), then writes persona tags, the run's intent, and any label the person changed (marked manual so automatic labelling leaves it).

## Data

- Reads: `brand_profiles`, `brain_items`, `ai_prompts` (existing prompts), Tinybird `discovery_search_questions` (GSC and Bing facts) and `events_fanouts`, social listening threads.
- Writes: none during discovery. `dataforseo_cache` for PAA results.
- On save: `ai_prompts` (with `branding`, `branding_source`, `intent`, `intent_source`, `tag_ids`), `ai_topics`, `prompt_tags`.
- Upstash: rate limiter keys under `orchly:discovery:rl:*`.

## Background jobs

None. Discovery runs inside the request (streamed). The batch save writes the intent the run assigned; `addPrompts` then sends `ai-visibility/prompts.added`, so `prompt-intent-on-add` labels any prompt still without intent; the hourly `prompt-intent-sweep` is the backstop if that event is lost.

## External services / models

- AI Gateway: `anthropic/claude-sonnet-5` for topics and prompts.
- DataForSEO SERP (People Also Ask), Context.dev web search (Reddit threads), Google Search Console API (live fallback).

## Things to check

- Streaming a run: POST `/api/ai-visibility/discovery` with `stream: true`; every stage emits a `progress` line, and skipped sources say why (not connected, empty, slow). A run with zero evidence from every source still produces prompts, from context only.
- Prompts added recently with their labels:

```sql
select branding, branding_source, intent, intent_source, count(*)
from ai_prompts where created_at > now() - interval '7 days' group by 1,2,3,4;
```

## Gotchas and decisions

- The model is trusted for wording, not for the mix: slot counts come from arithmetic and branding is re-checked in code.
- Search Console data before a sync lands is fetched live, because onboarding connects GSC and runs discovery minutes apart.
- Fan-out queries are search fragments; they are shown to the writer as evidence, never saved as prompts.
- The comment in `src/lib/prompt-discovery/index.ts` mentions a `save.ts`; saving actually lives in `src/lib/tracking/prompt-batch.ts`.
- Replaced the older prompt suggestions and the retired topic map; do not revive `content_gap` style generation.

## Key files

- `src/lib/prompt-discovery/index.ts`, `src/lib/prompt-discovery/evidence.ts`, `src/lib/prompt-discovery/plan.ts`, `src/lib/prompt-discovery/generate.ts`
- `src/lib/rate-limit/spend.ts` (its rate limit)
- `src/app/api/ai-visibility/discovery/route.ts`
- `src/lib/tracking/prompt-batch.ts`, `src/lib/tracking/prompts.ts`
