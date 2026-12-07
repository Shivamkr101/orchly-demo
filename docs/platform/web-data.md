# Web data: reading websites and web search

Orchly reads websites in several places: the brand's home page during onboarding, its key pages
and brand marks for Brand Brain, the pages AI answers cite, and pages a person adds as a source.
Prompt discovery also searches the web for questions people ask. All of it goes through one
interface, `src/lib/web-data`, and any of these providers can answer it.

| Provider | Set | Pages | JavaScript sites and bot walls | Web search | Brand colours and fonts |
|---|---|---|---|---|---|
| Built-in (default) | nothing | yes | no | no | from the page's CSS |
| Bright Data | `BRIGHTDATA_UNLOCKER_ZONE` (with `BRIGHTDATA_API_KEY`) | yes | yes | with `BRIGHTDATA_SERP_ZONE` | from the page's CSS |
| Firecrawl | `FIRECRAWL_API_KEY`, or `FIRECRAWL_API_URL` for a self-hosted Firecrawl | yes | yes | yes | yes |
| Context.dev | `CONTEXT_DEV_API_KEY` | yes | yes | yes | yes |

With none set, the built-in provider reads pages with a plain fetch. That works for most
server-rendered sites, costs nothing and needs no account, but it cannot read pages built in the
browser or protected by bot checks, and prompt discovery skips its web search.

Bright Data is the shortest path for most installs: AI Visibility already needs its key. In the Bright
Data dashboard, Proxies & Scraping, add a **Web Unlocker** zone and set its name as
`BRIGHTDATA_UNLOCKER_ZONE`; add a **SERP API** zone for search (`brightdata-setup.md`).

## Choosing one

`WEB_DATA_PROVIDER` names the provider: `context-dev`, `firecrawl`, `brightdata` or `builtin`.
Unset, the first configured one in that order is used. Naming a provider whose keys are missing
stops the app at startup with the variable to set. Settings, Install, Status shows which provider is
in use and what it cannot do.

## Adding a provider

Implement `WebDataClient` (`src/lib/web-data/types.ts`) in one file next to the others, add its name to
`WebDataVendor` and its keys to `src/lib/web-data/vendor.ts`, and construct it in `getWebData()`. A
method the service cannot do throws `WebDataError` with code `UNSUPPORTED`, or returns null where
the contract allows it. Record paid calls with `meterCall`, and add the vendor's unit kinds to
`src/lib/services/provider-rates.ts`. `src/lib/web-data/__tests__/providers.test.ts` shows the
canned-answer tests each client has.
