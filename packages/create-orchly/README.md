<p align="center">
  <a href="https://orchly.ai"><img src="https://raw.githubusercontent.com/orchly-ai/orchly/main/.github/assets/logo.png" height="44" alt="Orchly AI"></a>
</p>

<h3 align="center">Self-host Orchly, the open-source AI search visibility platform, in one command</h3>

<p align="center">
  See how ChatGPT, Perplexity, Gemini, Claude, Google AI Mode and AI Overviews talk about your
  brand, which sources they cite, and how much traffic AI sends you.
</p>

<p align="center">
  <a href="https://github.com/orchly-ai/orchly"><strong>GitHub</strong></a> ·
  <a href="https://github.com/orchly-ai/orchly/blob/main/docs/platform/self-hosting-docker.md"><strong>Docker guide</strong></a> ·
  <a href="https://orchly.ai"><strong>Orchly Cloud</strong></a> ·
  <a href="https://github.com/orchly-ai/orchly/issues"><strong>Issues</strong></a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/orchly-ai/orchly/main/.github/assets/01-dashboard.webp" alt="The Orchly dashboard: visibility score, share of voice, sentiment and average position, next to a competitor leaderboard" width="100%">
</p>

## Quick start

```bash
npx create-orchly
```

It sets up Orchly on your own machine or server:

1. clones [Orchly](https://github.com/orchly-ai/orchly) into a new folder;
2. asks for your Supabase project (Supabase Cloud, or Supabase's own self-hosted stack);
3. generates every secret and writes `docker/.env`;
4. applies the database schema;
5. starts Orchly with ClickHouse, Redis and Inngest in Docker Compose.

Open the app, sign up, and the first account owns the install. Settings, Install, Status then shows
which keys each feature still needs: a [Bright Data](https://github.com/orchly-ai/orchly/blob/main/docs/platform/brightdata-setup.md)
key to collect AI answers, and an [AI provider](https://github.com/orchly-ai/orchly/blob/main/docs/platform/ai-providers.md)
(Vercel AI Gateway, OpenRouter, your own OpenAI, Anthropic or Google key, or a local model server).

## What you get

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="https://raw.githubusercontent.com/orchly-ai/orchly/main/.github/assets/02-citations.webp" alt="Citations: the pages and domains AI answers cite for your topics">
      <p><strong>Citation gaps.</strong> The pages and domains AI cites for your topics, which of them name you, and which name only your competitors.</p>
    </td>
    <td width="50%" valign="top">
      <img src="https://raw.githubusercontent.com/orchly-ai/orchly/main/.github/assets/07-competitors.webp" alt="Competitors: a matrix of visibility for each brand on each prompt">
      <p><strong>Competitor benchmarking.</strong> Visibility for every brand on every prompt, platform and topic, so you see exactly where a competitor wins.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="https://raw.githubusercontent.com/orchly-ai/orchly/main/.github/assets/05-perception.webp" alt="Perception: sentiment, what AI says most about you, and a fact check against your own facts">
      <p><strong>Perception and fact check.</strong> What AI says about you, the objections it raises, and its claims checked against the facts in your Brand Brain.</p>
    </td>
    <td width="50%" valign="top">
      <img src="https://raw.githubusercontent.com/orchly-ai/orchly/main/.github/assets/06-ai-traffic.webp" alt="AI traffic: crawler and human visits from ChatGPT, Perplexity, Claude and Gemini">
      <p><strong>AI traffic analytics.</strong> AI crawler visits and the people AI assistants send you, by platform, page and country.</p>
    </td>
  </tr>
</table>

Plus every answer with its sources, Shopping, prompt discovery, query fan-outs, Search Console, GA4
and Bing per page, shared reports, a REST API and an MCP server.

## Requirements

- Node 22 or later, git, and Docker with Compose
- A Supabase project: Supabase Cloud or Supabase's self-hosted stack

## Options

```bash
npx create-orchly [folder] [options]
```

| Option | |
|---|---|
| `[folder]` | Where to set up (default `orchly`); must be new or empty |
| `--ref <branch\|tag>` | What to check out. Default: the latest release, which runs its published image; a branch is built from source |
| `--no-start` | Write the configuration and apply the schema, but don't start the containers |
| `-h`, `--help` | Show the options |

## Other ways to run Orchly

- **Vercel or Cloudflare Workers:** the Deploy buttons in the [Orchly README](https://github.com/orchly-ai/orchly#self-hosting).
- **Orchly Cloud:** hosted for you at [orchly.ai](https://orchly.ai).

## License

`create-orchly` and Orchly are open source under [AGPL-3.0](https://github.com/orchly-ai/orchly/blob/main/LICENSE).
