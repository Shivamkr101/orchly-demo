# Brand Brain

What every agent knows about the customer's business. It is a store of small, sourced statements (items): facts that can be checked ("Essential is $49 a month") and guidelines to follow ("Spell it Sourceloop"), in five fixed sections, plus uploaded files and the site's key pages. It fills itself from the website at onboarding, from uploaded files and from chat, and every agent prompt carries a budgeted summary of it. Perception fact checks are judged against its facts.

## Where it lives

- UI: `/[workspaceSlug]/brand-brain` and `/[workspaceSlug]/brand-brain/[section]`. Sections (`src/components/brand-brain/section-ids.ts`): overview, company, competitors, products, audience, strategy, voice, visual, files, website, personal.
- API: `src/app/api/brain/` (`/api/brain`, `items/[id]`, `items/[id]/resolve`, `review`, `groups`, `groups/[id]`, `files`, `files/[id]`, `website`, `strategy`, `setup`). Brand profile fields: `/api/brand-profile`.
- Library: `src/lib/brain/` (`types.ts`, `items.ts`, `learn.ts`, `draft.ts`, `files.ts`, `website.ts`, `onboard.ts`, `prompt.ts`, `embed-sweep.ts`).
- Jobs: `src/inngest/brand-brain.ts` (`BRAND_BRAIN_FUNCTIONS`).
- Agent tools: `get_brand_brain` (every agent) and `remember` (chat); changes through the shared `manage_brand_brain` (actions `add_to_brand_brain`, `update_brand_brain`, `remove_from_brand_brain`, `add_brain_file`, `remove_brain_files`, `update_brand_profile`); it is searched with the shared `search` (kind brand_brain) and its files read through `list_records` (kind brain_files) and `inspect` (kind brain_file), which every agent gets.

## How it works

1. **Model.** An item (`brain_items`) has a `kind` (fact or guideline), a `section` (`BRAIN_SECTIONS`: company, products, audience, strategy, voice), an optional `group_id` (`brain_groups`, named by the person), a `status` (`active`, `review`, `off`), a `source`, and an embedding. Personal items belong to one user (`scope`, `user_id`) and have no section. Strategy items carry a `review_at`; past it they pause until confirmed.
2. **One way in.** Every source ends in `addItems` (`items.ts`), which compares each new statement with what the workspace knows (`brain_nearest_items`):
   - near-identical: skipped;
   - close, from a person: stored as given;
   - close, from a machine: one model call (`judgeOverlaps`) says same, conflict or different; a conflict is stored for review next to the existing item (`conflicts_with`), so a website re-read never silently overwrites what someone typed.
3. **First fill.** Onboarding (and `/api/brain/setup`) sends `brain/setup`. `brain-setup` runs three retryable steps: `indexKeyPages` (map the site, scrape home, pricing, product, about and similar into `page_content`), `fillProfile` (Company overview, voice description, image art direction, colours, only where empty on `brand_profiles`), `fillBrain` (draft items into company, products, audience and voice; own-site facts go live). Strategy is left to the person. It always ends by sending `brain/setup.completed`, which Perception setup waits for.
4. **Files.** The page extracts text from PDFs and Word files in the browser; agents bring text from URLs or attachments. `addFile` (`files.ts`) stores the file (`brain_files`), chunks it on paragraph boundaries (~1,600 chars) into `brain_file_chunks`, and sends `brain/file.added`; `brain-file-added` drafts facts into review.
5. **Website.** `brain-website-cron` (1st of the month, 05:00 UTC) sends `brain/website.read` per live workspace with a brand URL. `readWebsite` reads the key pages from `page_content` (no scraping; the content index keeps them current), pinned pages, the home page, then up to 8 key paths (at most two under any top-level path), and re-drafts only pages whose `content_hash` changed (`brain_website_pages`).
6. **Embeddings.** `brain-embed-sweep` (03:30 UTC nightly) embeds anything stored without a vector so search and duplicate checks see it.
7. **Agents read it.** `prompt.ts` builds one block in the cached part of every agent prompt, with a per-section budget (voice and strategy first). What does not fit is named with a count so the agent fetches it with `get_brand_brain`.

## Data

- `brain_items`, `brain_groups`: the items and the person's groups.
- `brain_files`, `brain_file_chunks`: whole documents and searchable chunks (`fts`, `embedding`).
- `brain_website_pages`: key pages read, with `content_hash`, `pinned`, `facts_drafted`.
- `brand_profiles`: overview (`about_the_brand`), `writing_style`, `image_style_guide`, `brand_colors`, `business_profile`, `cover_image_refs`.
- `page_content`: site page text shared with Page 360 and agents.
- RPC `brain_nearest_items` (vector search for duplicates).
- Storage `knowledge-base-documents`: legacy file objects (removed when a file is deleted).

## Background jobs

| Inngest id | Trigger | Concurrency |
|---|---|---|
| `brain-setup` | `brain/setup` | 1 per workspace, 5 global |
| `brain-file-added` | `brain/file.added` | 1 per workspace, 5 global |
| `brain-website-read` | `brain/website.read` | 1 per workspace, 5 global |
| `brain-website-cron` | cron `0 5 1 * *` | none |
| `brain-embed-sweep` | cron `30 3 * * *` | 1 |

One workspace at a time per job, so two sources landing together cannot both add the same fact.

## External services / models

`BRAIN_MODEL` (default `anthropic/claude-haiku-4.5`) through the AI Gateway for drafting, overlap judging and priorities, metered as free platform upkeep; `openai/text-embedding-3-small` for embeddings; the web-data layer for the first page scrape.

## Things to check

```sql
-- Items per section and status (a new workspace should have active company/products/audience/voice items within minutes of onboarding)
select section, status, count(*) from brain_items where workspace_id = '<id>' group by 1,2;
-- Items waiting for an embedding (the nightly sweep should keep this near zero)
select count(*) from brain_items where embedding is null;
-- Files that failed to process
select status, count(*) from brain_files group by 1;
```

## Gotchas and decisions

- A machine never overwrites a person: overlaps from machine sources become review items.
- Strategy is never drafted from the website; guessing priorities would steer every agent wrong.
- `brain/setup.completed` is sent on every exit path (including no website), because Perception setup waits up to 15 minutes for it.
- The website read uses `page_content` rather than scraping so a monthly re-read costs nothing when pages are unchanged.
- The prompt block is budgeted; adding sections or long guidelines trades directly against every agent turn's cost.

## Key files

- `src/lib/brain/items.ts`, `src/lib/brain/types.ts`, `src/lib/brain/learn.ts`, `src/lib/brain/draft.ts`
- `src/lib/brain/onboard.ts`, `src/lib/brain/website.ts`, `src/lib/brain/files.ts`, `src/lib/brain/prompt.ts`
- `src/inngest/brand-brain.ts`
- `src/components/brand-brain/section-ids.ts`
