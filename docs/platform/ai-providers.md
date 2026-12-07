# AI providers

Orchly uses language models to analyse AI answers (brands, sentiment, sources), write topics and
prompts, build Brand Brain and group Perception terms, and embeddings for search. Every call names
its model as `vendor/model` (for example `google/gemini-3.1-flash-lite`) and gets it from
`src/lib/ai/models.ts`, which serves it through the configured provider.

| Provider | Set | Serves |
|---|---|---|
| Vercel AI Gateway | `AI_GATEWAY_API_KEY`; on Vercel, nothing (the project's own token) | every model as named, with the cost of each call |
| OpenRouter | `OPENROUTER_API_KEY` | every model as named |
| OpenAI, Anthropic, Google | `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY` (any or all) | each vendor's models with its own key; the others through a stand-in |
| OpenAI-compatible server (Ollama, vLLM, LM Studio, Azure OpenAI, Together, ...) | `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL_FAST`, `AI_MODEL_STRONG`, `AI_EMBEDDING_MODEL` | the models you name |

`AI_PROVIDER` names one: `gateway`, `openrouter`, `openai`, `anthropic`, `google` or `compatible`.
Unset, the first configured in the table's order is used, and on Vercel AI Gateway is the default.
A named provider without its keys stops the app at startup with the variable to set. Settings,
Install, Status shows the provider in use and anything it cannot do.

## Stand-in models

With direct keys, a model from a vendor without a key is served by a model of the same size from the
first configured vendor: a fast one (`gpt-5-mini`, `claude-haiku-5.5`, `gemini-3.1-flash-lite`) for
fast models, otherwise a strong one (`gpt-5.6-terra`, `claude-sonnet-5`, `gemini-3.5-flash`).
`AI_MODEL_FAST` and `AI_MODEL_STRONG` replace those choices; on OpenRouter they replace every model.

## What needs a particular vendor

- **The Claude engine in AI Visibility** asks Claude itself, with Anthropic's web search, so it runs
  only on AI Gateway or with `ANTHROPIC_API_KEY`. Elsewhere its runs fail with that message rather
  than store another model's answer as Claude's. ChatGPT, Perplexity, Gemini and Google's AI answers
  come from Bright Data and need no AI provider.
- **Embeddings** (Brand Brain search, Perception grouping, the page index) are stored as 1,536
  numbers. They come from OpenAI's `text-embedding-3-small`, or Google's `gemini-embedding-001` asked
  for 1,536 dimensions, or `AI_EMBEDDING_MODEL`. Anthropic has no embedding model: with only
  `ANTHROPIC_API_KEY`, those features find nothing until an OpenAI or Google key is added.
- **Images** (paid features) need AI Gateway or `OPENAI_API_KEY`.

## Cost

AI Gateway reports the cost of every call, and usage records store it. Other providers report
tokens only; the records keep the token counts with no cost, and the provider's own dashboard has
the bill.
