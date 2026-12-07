# Bright Data setup

Bright Data is how Orchly asks AI engines and Google the prompts a workspace tracks. It is the one
data provider Orchly is built on: without `BRIGHTDATA_API_KEY`, AI Visibility, Shopping and
Perception collect no answers, and Settings, Install, Status says so. Each install uses its own
Bright Data account and pays Bright Data directly.

## What Orchly buys

Every purchase is a call to a scraper in Bright Data's Web Scraper API library, by dataset id. The
ids are Bright Data's public ones, the same on every account, so nothing has to be created per
scraper.

| Scraper | Dataset id | Used for | Code |
|---|---|---|---|
| ChatGPT | `gd_m7aof0k82r803d5bjm` | AI Visibility, Shopping, Perception | `src/lib/ai-visibility/scraping-service/brightdata.ts` |
| Gemini | `gd_mbz66arm2mf9cu856y` | same | same |
| Perplexity | `gd_m7dhdot1vw9a7gc1n` | same | same |
| Google AI Mode | `gd_mcswdt6z2elth3zqr2` | same | same |
| Google search | `gd_mfz5x93lmsjjjylob` | AI Overviews, Google rankings | `src/lib/brightdata/google-search.ts` |

Paid editions add a Reddit posts scraper for social listening. Claude is asked through the AI gateway, not Bright Data. Bright Data bills per record: one tracked
prompt on one engine is one record per run.

## Steps

1. **Account and key.** Sign up at brightdata.com. Under Account settings, API keys, create a key
   and set it as `BRIGHTDATA_API_KEY`. Keep it server-side: it spends money.
2. **Daily ceiling.** `BRIGHTDATA_DAILY_RECORD_BUDGET` caps the records bought per UTC day across the
   install (default 10,000, `src/lib/brightdata/daily-budget.ts`). Past it, purchases stop until
   midnight UTC. Set it to what you are prepared to spend in a day; it only exists to stop a
   runaway loop.
3. **Webhook (recommended).** Scrapes that take longer than a few minutes finish in the background.
   With `BRIGHTDATA_WEBHOOK_SECRET` set (any long random string, `openssl rand -hex 32`), Bright Data
   calls `<app URL>/api/webhooks/brightdata/snapshot` when each one is ready, carrying the secret.
   Without it, the background job polls for the result, which costs more Inngest runs
   (`src/lib/brightdata/snapshot-webhook.ts`). Set it only where Bright Data can reach the install
   from the internet.
4. **SERP API zone (optional).** When the Google search scraper fails or answers without results,
   Orchly can ask Bright Data's SERP API instead. In the Bright Data dashboard, Proxies & Scraping,
   add a **SERP API** zone and set its name as `BRIGHTDATA_SERP_ZONE`. Without it the search fails
   with the scraper's error. The same zone answers web search for prompt discovery.
5. **Web Unlocker zone (optional).** To read websites through Bright Data (sites that need
   JavaScript or block bots), add a **Web Unlocker** zone and set its name as
   `BRIGHTDATA_UNLOCKER_ZONE` (`web-data.md`).

Restart or redeploy after setting them (on Docker, `docker compose -f docker/compose.yaml up -d`).

## Checking it

- Settings, Install, Status: "AI Visibility and Shopping answers (Bright Data)" is on.
- Add a prompt in AI Visibility and run it: answers arrive within a few minutes, longer for a queued
  scrape.
- The Bright Data dashboard lists each scraper's requests and records, which is also where the bill
  comes from.
- A run stored as "Bright Data did not answer within ..." is a timeout on Bright Data's side
  (`src/lib/brightdata/timeouts.ts`); the next scheduled run tries again.
- Runs failing with `HTTP 401`: the key is wrong or revoked. Any other HTTP error carries Bright
  Data's own message in the stored failure (`BrightDataError`).

## Key files

- `src/lib/brightdata/client.ts`: the one Datasets API client (key, time bounds, parsing)
- `src/lib/brightdata/daily-budget.ts`, `src/lib/brightdata/snapshot-webhook.ts`, `src/lib/brightdata/google-search.ts`
- `src/app/api/webhooks/brightdata/snapshot/route.ts`
