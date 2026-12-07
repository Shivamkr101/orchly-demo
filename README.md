<p align="center">
  <a href="https://orchly.ai"><img src=".github/assets/logo.png" height="48" alt="Orchly AI"></a>
</p>

<h3 align="center">The open-source AI search visibility platform</h3>

<p align="center">
  Track how ChatGPT, Perplexity, Gemini, Claude, Google AI Mode and AI Overviews talk about your
  brand, which sources they cite, and how much traffic AI sends you. Self-host it for free.
</p>

<p align="center">
  <a href="https://orchly.ai"><strong>Website</strong></a> ·
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="docs/platform/self-hosting.md"><strong>Self-hosting guide</strong></a> ·
  <a href="#faq"><strong>FAQ</strong></a> ·
  <a href="https://orchly.ai"><strong>Orchly Cloud</strong></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-a3126f" alt="License: AGPL-3.0"></a>
  <a href="https://github.com/orchly-ai/orchly/actions/workflows/tests.yml"><img src="https://github.com/orchly-ai/orchly/actions/workflows/tests.yml/badge.svg" alt="Tests"></a>
  <a href="https://www.npmjs.com/package/create-orchly"><img src="https://img.shields.io/npm/v/create-orchly?label=npx%20create-orchly&color=2496ed" alt="npx create-orchly"></a>
  <a href="https://github.com/orchly-ai/orchly/stargazers"><img src="https://img.shields.io/github/stars/orchly-ai/orchly?style=flat&color=f98fd3" alt="GitHub stars"></a>
</p>

<p align="center">
  <img src=".github/assets/01-dashboard.webp" alt="The Orchly dashboard: visibility score, share of voice, sentiment and average position over 30 days, next to a competitor leaderboard" width="100%">
</p>

## What is Orchly?

Orchly is an open-source platform for **AI search visibility**, also called generative engine
optimization (GEO), answer engine optimization (AEO) or LLM brand monitoring. It runs the questions
your customers ask AI assistants, records every answer, and shows:

- **whether AI recommends you**, in what position and with what sentiment, next to your competitors;
- **which pages and domains AI cites**, and which of them mention only your competitors;
- **what AI says about you**, checked against your own facts;
- **how many people AI sends to your site**, and which AI crawlers read your pages.

It joins that with Google Search Console, GA4 and Bing, so AI search and classic search sit in one
place. You can run it on your own infrastructure under the AGPL-3.0 license, or use
[Orchly Cloud](https://orchly.ai), the hosted version.

## Supported AI engines

| Engine | How answers are collected |
|---|---|
| ChatGPT | As users see them in the app, through your Bright Data account |
| Perplexity | Same |
| Google AI Overviews | Same |
| Google AI Mode | Same |
| Gemini | Same |
| Claude | Through your AI provider (Anthropic key or Vercel AI Gateway) |

## What you get

<table>
  <tr>
    <td width="50%" valign="top">
      <img src=".github/assets/02-citations.webp" alt="Citations: the pages and domains AI answers cite for your topics">
      <h4>Citation gaps</h4>
      The pages and domains AI cites for your topics, which of them name you, and which name only
      your competitors.
    </td>
    <td width="50%" valign="top">
      <img src=".github/assets/07-competitors.webp" alt="Competitors: a matrix of visibility for each brand on each prompt">
      <h4>Competitor benchmarking</h4>
      Visibility for every brand on every prompt, platform and topic, so you see exactly where a
      competitor wins.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src=".github/assets/05-perception.webp" alt="Perception: sentiment, what AI says most about you, and a fact check against your own facts">
      <h4>Perception and fact check</h4>
      What AI says about you, the objections it raises, and its claims checked against the facts in
      your Brand Brain.
    </td>
    <td width="50%" valign="top">
      <img src=".github/assets/08-responses.webp" alt="A single AI answer with detected brands, sentiment and the sources it cited">
      <h4>Every answer, with sources</h4>
      Read each answer that mentions you: brands detected, your position, sentiment, and the
      citations behind it.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src=".github/assets/06-ai-traffic.webp" alt="AI traffic: crawler and human visits from ChatGPT, Perplexity, Claude and Gemini">
      <h4>AI traffic analytics</h4>
      AI crawler visits and the people AI assistants send you, by platform, page and country. From
      a Cloudflare Worker, Vercel middleware or the WordPress plugin; GA4 for site builders.
    </td>
    <td width="50%" valign="top">
      <h4>And the rest</h4>
      <ul>
        <li><b>Shopping</b>: your products in AI shopping answers.</li>
        <li><b>Prompt discovery</b>: prompts built from real questions in Search Console, Bing, Reddit and People Also Ask.</li>
        <li><b>Query fan-outs</b>: the searches an AI runs behind one answer.</li>
        <li><b>Organic search and Page 360</b>: Search Console, GA4 and Bing per page.</li>
        <li><b>Brand Brain</b>: the facts and voice everything is checked against.</li>
        <li><b>Shared reports</b>: a link your client or boss can open.</li>
        <li><b>REST API and MCP server</b>: the same data in your own tools and AI assistants.</li>
      </ul>
    </td>
  </tr>
</table>

### On Orchly Cloud

[Orchly Cloud](https://orchly.ai) runs this same code with paid features added on top. These are not
in this repository:

<table>
  <tr>
    <td width="50%" valign="top">
      <img src=".github/assets/03-opportunities.webp" alt="Opportunities found by agents, on a board: cited sources, missing pages and wrong claims">
      <h4>Opportunities</h4>
      Agents turn your answers, citations and search data into a ranked list of fixes.
    </td>
    <td width="50%" valign="top">
      <img src=".github/assets/04-agents.webp" alt="Agents that write content, correct wrong claims and pitch publishers">
      <h4>Agents</h4>
      Agents write and refresh pages, correct what AI gets wrong, and pitch the sites AI cites.
    </td>
  </tr>
</table>

## How it works

1. **Add your brand.** Orchly reads your website and builds a Brand Brain: what you sell, to whom,
   and the facts AI should get right.
2. **Pick prompts.** It suggests the questions buyers ask, from Search Console, Bing, Reddit and
   People Also Ask, grouped by topic. Add your own or import a CSV.
3. **Collect answers.** Every day, each prompt runs on the AI engines you choose, in the country you
   choose.
4. **Read the results.** Mentions, rank, sentiment, citations, competitor share of voice and AI
   traffic, per prompt, topic, page and engine. Share a report link, or pull the data through the
   REST API or the MCP server.

## Quick start

```bash
npx create-orchly
```

The installer clones Orchly, asks for your Supabase project, generates every secret, applies the
database schema and starts Orchly with ClickHouse, Redis and Inngest in Docker Compose. Open the
app and sign up: the first account owns the install.

Or deploy to Vercel or Cloudflare Workers:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Forchly-ai%2Forchly&project-name=orchly&repository-name=orchly&env=TINYBIRD_HOST%2CTINYBIRD_READ_TOKEN%2CTINYBIRD_INGEST_TOKEN%2CUPSTASH_REDIS_REST_URL%2CUPSTASH_REDIS_REST_TOKEN%2CINNGEST_EVENT_KEY%2CINNGEST_SIGNING_KEY%2CVISITOR_HASH_SECRET%2CBRIGHTDATA_API_KEY%2CORCHLY_MIGRATE_ON_DEPLOY&envDefaults=%7B%22ORCHLY_MIGRATE_ON_DEPLOY%22%3A%221%22%7D&envDescription=Tinybird%2C%20Upstash%20Redis%20and%20Inngest%20keys%2C%20your%20Bright%20Data%20API%20key%20%28collects%20the%20AI%20answers%29%2C%20a%20random%20VISITOR_HASH_SECRET%20%28openssl%20rand%20-hex%2032%29%2C%20and%20ORCHLY_MIGRATE_ON_DEPLOY%3D1%20so%20each%20deploy%20applies%20the%20database%20migrations.&envLink=https%3A%2F%2Fgithub.com%2Forchly-ai%2Forchly%2Fblob%2Fmain%2Fdocs%2Fplatform%2Fdeploy-buttons.md%23vercel&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22supabase%22%2C%22productSlug%22%3A%22supabase%22%7D%5D)
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/orchly-ai/orchly)

| Path | Start with | Guide |
|---|---|---|
| Docker (any server) | `npx create-orchly` | [self-hosting-docker.md](docs/platform/self-hosting-docker.md) |
| Vercel | Deploy button | [deploy-buttons.md](docs/platform/deploy-buttons.md) |
| Cloudflare Workers | Deploy button | [deploy-buttons.md](docs/platform/deploy-buttons.md) |

All three run the same code and the same Supabase schema, and every feature works on each.
[self-hosting.md](docs/platform/self-hosting.md) compares them.

## What you need

| | Needed for | Guide |
|---|---|---|
| **Supabase** project (Supabase Cloud or self-hosted) | Everything: database and sign-in | [self-hosting.md](docs/platform/self-hosting.md) |
| **Bright Data** account | Collecting AI answers: AI Visibility, Perception, Shopping | [brightdata-setup.md](docs/platform/brightdata-setup.md) |
| **An AI provider**: Vercel AI Gateway, OpenRouter, your own OpenAI, Anthropic or Google key, or any OpenAI-compatible server | Reading answers, Brand Brain, prompt suggestions | [ai-providers.md](docs/platform/ai-providers.md) |
| Google OAuth client (optional) | Search Console, GA4 and Google sign-in | [google-setup.md](docs/platform/google-setup.md) |
| Firecrawl, Bright Data Web Unlocker or Context.dev (optional) | Reading JavaScript-heavy sites and web search; a built-in reader works without one | [web-data.md](docs/platform/web-data.md) |

On Vercel and Cloudflare you also bring Tinybird, Upstash Redis and Inngest (free tiers are enough
to start); Docker runs their open-source equivalents for you. In the app, **Settings, Install,
Status** shows what is connected and which keys each feature still needs.

## Editions

| | Community (this repository) | Orchly Cloud |
|---|---|---|
| AI Visibility, citations, competitors, perception, fan-outs | ✓ | ✓ |
| Shopping, prompt discovery, Brand Brain | ✓ | ✓ |
| Organic search, Page 360, AI traffic | ✓ | ✓ |
| Shared reports, REST API, MCP server, WordPress plugin | ✓ | ✓ |
| Unlimited workspaces, users and prompts | ✓ | By plan |
| Opportunities, agents, content, Site Health | | ✓ |
| Hosting, updates and AI answer collection included | You run it | ✓ |
| Price | Free; you pay your own providers | Subscription |

### On Orchly Cloud

[Orchly Cloud](https://orchly.ai) runs this same code with paid features on top. These are not in
this repository:

<table>
  <tr>
    <td width="50%" valign="top">
      <img src=".github/assets/03-opportunities.webp" alt="Opportunities found by agents, on a board: cited sources, missing pages and wrong claims">
      <h4>Opportunities</h4>
      Agents turn your answers, citations and search data into a ranked list of fixes.
    </td>
    <td width="50%" valign="top">
      <img src=".github/assets/04-agents.webp" alt="Agents that write content, correct wrong claims and pitch publishers">
      <h4>Agents</h4>
      Agents write and refresh pages, correct what AI gets wrong, and pitch the sites AI cites.
    </td>
  </tr>
</table>

## FAQ

**What is AI search visibility, GEO or AEO?**
How often, and how well, AI assistants mention your brand when people ask them for advice.
Generative engine optimization (GEO) and answer engine optimization (AEO) are the work of improving
it. You can't improve what you don't measure, and Search Console shows none of it.

**Is Orchly free?**
The community edition in this repository is free to self-host, with no limits on workspaces, users
or prompts. You pay your own providers directly: Bright Data per answer collected, and your AI
provider for the analysis. Orchly Cloud is the paid, hosted version with everything included.

**Why Bright Data instead of calling the AI APIs?**
An API answer is not what people see. ChatGPT, Perplexity and Google answer differently in their
apps, with web search, citations and shopping results. Bright Data collects the answers as users
see them, in the country you choose.

**Which AI provider can I use for the analysis?**
Vercel AI Gateway, OpenRouter, your own OpenAI, Anthropic or Google key, or any OpenAI-compatible
server such as Ollama or vLLM. See [ai-providers.md](docs/platform/ai-providers.md).

**How is Orchly different from Profound, Peec AI or Otterly?**
Those are closed, hosted products. Orchly is open source: you can run it on your own servers, keep
the data in your own database, read and change the code, and pay providers at cost. It also covers
the traffic side, with AI crawler and AI referral analytics next to Search Console and GA4.

**Can I use it for my company or my agency's clients?**
Yes. Under the AGPL-3.0 you can use Orchly for any purpose, commercial included. If you change the
code and let others use your changed version over a network, you must publish your changes under
the same license. Running it unchanged, for yourself or for clients, needs nothing extra. (This is
a summary, not legal advice: the [LICENSE](LICENSE) is the full text.)

**Does a self-hosted install send data to Orchly?**
Once a day it sends an install ping: a random install id, the version, edition, deploy path, the
domain it runs on, and counts of workspaces, users and tracked prompts. Never prompts, answers,
customer data, emails or keys. Set `ORCHLY_TELEMETRY_DISABLED=1` to turn it off. Details in
[telemetry.md](docs/platform/telemetry.md).

**How do I upgrade?**
Docker: check out the new release, apply the migrations, then restart
([steps](docs/platform/self-hosting-docker.md#upgrade)). Vercel: redeploy from the latest code; the
button's setup applies migrations on each deploy. Cloudflare: apply the migrations, then redeploy
([steps](docs/platform/deploy-buttons.md)). Releases can be skipped:
migrations upgrade any earlier install without losing data.

## License

Orchly is licensed under the [GNU AGPL-3.0](LICENSE). The WordPress plugin in `wordpress-plugin/` is
licensed under the GPL v2 or later, as its headers state. Third-party components keep their own
licenses. Copyright (c) 2025-present BrightSumo Technologies (Orchly AI).

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the
conventions and checks, and contributors sign the [CLA](CLA.md) once, in the pull request. Security
issues go to the address in [SECURITY.md](SECURITY.md), not to public issues. To run Orchly from
source, start with [docs/development.md](docs/development.md); the architecture is in
[docs/architecture.md](docs/architecture.md).
