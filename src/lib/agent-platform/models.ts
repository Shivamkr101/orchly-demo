/**
 * The default model for every agent surface, one client-safe constant so a change is one edit. Sonnet
 * 5 over Sonnet 4.5: on the same article section, about 40% more words per second and more concrete
 * writing at the same cost per word (a third cheaper per token, ~50% more tokens). Credits need no
 * per-model table: every call is priced from AI Gateway's reported cost (creditsFor).
 */
export const DEFAULT_MODEL_ID = 'anthropic/claude-sonnet-5';

/**
 * The models an agent can run on, in the order the builder offers them.
 *
 * Data only, so the builder's picker (which adds logos) and the server's validation of a new or
 * edited agent read the same list: an agent can never be saved with a model the picker would not
 * show, whether a person or Orchly Agent built it.
 */
export interface AgentModel {
  value: string;
  name: string;
  provider: string;
  /**
   * Relative price, 1 (cheapest) to 4, shown in the picker as one to four dollar signs.
   *
   * Derived, not judged: price one typical agent turn (30k tokens in, 2k out) at the model's
   * AI Gateway list price, convert to credits (credit-pricing.ts: ceil(usd / 0.002)), and band it
   *   1: up to 10 credits   2: 11 to 35   3: 36 to 50   4: more than 50
   * so a chip means the same thing across vendors. A check recomputes every
   * chip from live pricing and fails on a mismatch, because a stale price chip is worse than none:
   * it is a number the customer trusts while it quietly drifts.
   *
   * It bands LIST price. A model that reasons more spends more output tokens than the reference
   * turn assumes, so two models sharing a chip can still differ in what a real turn costs.
   */
  cost: number;
  /**
   * How quick it feels and how far it can reason, 1 to 4, for the picker's meters.
   *
   * Editorial, and deliberately not dressed up as measurement the way `cost` is: `cost` is banded
   * from live list pricing and a script fails the build when it drifts, while these two are our
   * reading of the model, on the same scale as the blurb beside them. Four steps because the
   * meters are four dashes and a reader compares them across rows; a finer scale would imply a
   * precision nobody could act on.
   *
   * They move together with the blurb: change one and the other is probably wrong.
   */
  speed: number;
  intelligence: number;
  tag?: 'recommended' | 'smartest' | 'fastest';
  /**
   * On the picker's short list, under "Best models". A flag, not array position: featuring is a
   * judgement about one model, and position also drives the builder's list and the fallback walk.
   *
   * The set is chosen to SPAN, not to rank. Most people take the top few and never scroll, and a
   * shortlist of able-and-pricey models tells someone with a small, repetitive job that there is
   * nothing cheap here. So it holds the default, a fast all-rounder, a balanced alternative from
   * another maker, and one that costs a fraction of those; the credits line tells them apart.
   *
   * Nothing is featured that another featured model beats outright: Claude Haiku 4.5 is in Gemini 3.5
   * Flash's credit band, matches it on speed and is a step below on reasoning, so it is not featured.
   */
  featured?: boolean;
  blurb?: string;
  /**
   * The reasoning effort to request in chat, sent through the AI SDK's portable `reasoning` option.
   * Set only where BOTH hold:
   *   - AI Gateway lists 'low' among the model's effort values
   *     (Claude Haiku 4.5 has none), and
   *   - it measured faster and cheaper with the same answers (the three GPT-5.6 models over the same
   *     4 mixed prompts: Sol 12.3s and $0.0035 on "low" against 16.1s and $0.0044 on its own default,
   *     Terra 9.9s and $0.0035 against 11.7s and $0.0039, Luna faster on all four prompts at 5
   *     samples each; same tool calls either way). Gemini 3.1 Flash Lite supports it but does not
   *     reason by default: "low" switches reasoning ON for it, slower and dearer, so it has none.
   * Absent means nothing is sent and the model uses its own default.
   */
  effort?: 'low';
}

export const AGENT_MODELS: AgentModel[] = [
  { value: DEFAULT_MODEL_ID, name: 'Claude Sonnet 5', provider: 'anthropic', cost: 3, speed: 3, intelligence: 4, featured: true, tag: 'recommended', blurb: 'Best writing and agent work, fast', effort: 'low' },
  { value: 'google/gemini-3.5-flash', name: 'Gemini 3.5 Flash', provider: 'google', cost: 2, speed: 4, intelligence: 3, featured: true, blurb: 'Best balance of speed, quality, and cost', effort: 'low' },
  { value: 'anthropic/claude-sonnet-4.6', name: 'Claude Sonnet 4.6', provider: 'anthropic', cost: 4, speed: 2, intelligence: 4, blurb: 'Strong reasoning for complex tasks' },
  { value: 'anthropic/claude-haiku-4.5', name: 'Claude Haiku 4.5', provider: 'anthropic', cost: 2, speed: 4, intelligence: 2, blurb: 'Fast and affordable' },
  { value: 'deepseek/deepseek-v4-flash', name: 'DeepSeek V4 Flash', provider: 'deepseek', cost: 1, speed: 4, intelligence: 2, tag: 'fastest', blurb: 'Optimized for speed and low latency' },
  { value: 'openai/gpt-5.6-sol', name: 'GPT-5.6 Sol', provider: 'openai', cost: 4, speed: 2, intelligence: 4, blurb: "OpenAI's flagship, hardest reasoning and agent work", effort: 'low' },
  { value: 'openai/gpt-5.6-terra', name: 'GPT-5.6 Terra', provider: 'openai', cost: 3, speed: 3, intelligence: 3, featured: true, blurb: 'Balanced 5.6, everyday reasoning and tool use', effort: 'low' },
  { value: 'openai/gpt-5.6-luna', name: 'GPT-5.6 Luna', provider: 'openai', cost: 1, speed: 4, intelligence: 2, featured: true, blurb: 'Light and very cheap, quick with tools', effort: 'low' },
  { value: 'openai/gpt-5-mini', name: 'GPT-5 mini', provider: 'openai', cost: 1, speed: 4, intelligence: 2, blurb: 'Fast and capable, low cost', effort: 'low' },
  { value: 'google/gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite', provider: 'google', cost: 1, speed: 4, intelligence: 1, blurb: 'Ultra-fast, very low cost' },
  { value: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro', provider: 'deepseek', cost: 2, speed: 2, intelligence: 3, blurb: 'Strong reasoning, open weights' },
];

/**
 * What a `cost` band means, in the unit the customer is actually billed in.
 *
 * Here rather than in the picker, because the bands are DEFINED by these numbers: the doc on
 * AgentModel.cost is the rule ("1: up to 10 credits, 2: 11 to 35..."), and a band with no way to
 * read it back is a chip that means whatever the reader guesses. A check prices every model from
 * live AI Gateway rates and fails when one drifts out of its band, so these ranges stay true without
 * anyone maintaining a number per model.
 *
 * "A turn" is the reference turn the banding is computed against, 30k tokens in and 2k out. A model
 * that reasons harder spends more than that, which is why this is a range and not a figure.
 */
export const COST_BANDS: Record<number, string> = {
  1: 'Up to 10 credits a turn',
  2: '11 to 35 credits a turn',
  3: '36 to 50 credits a turn',
  4: 'Over 50 credits a turn',
};

export const costLabel = (cost: number): string => COST_BANDS[cost] ?? COST_BANDS[2];

/** The declared settings for a model id, or undefined when it is not one agents can run on. */
export function modelSpec(modelId: string): AgentModel | undefined {
  return AGENT_MODELS.find((m) => m.value === modelId);
}
