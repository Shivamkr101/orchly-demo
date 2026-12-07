/**
 * Every limit the agent runtime enforces, in one file, so chat and runs share one policy instead of
 * each loop growing its own. Deliberately conservative: each limit turns a silent, expensive failure
 * (a runaway loop, a context overflow, a hung provider) into a visible, cheap one.
 */

/**
 * Model calls per background run. Each is one durable step with the tool calls it makes, so a crash
 * or a function timeout repeats at most one call, and no step can outlive the platform's function
 * limit (three calls per step, at up to ten minutes each, could). 48 is the 16 turns of three rounds
 * that were enough for the full write/image/score/revise playbook.
 */
export const MAX_TURNS = 48;

/**
 * Spending ceiling for one background run, in credits.
 *
 * A safety net for a broken run (a looping agent, a tool failing in a new way each turn), never a
 * limit a normal run meets. Credits, not tokens: a token ceiling counts a cached re-read, billed at a
 * tenth of the price, the same as new writing, and stops finished articles that cost only slightly
 * more than usual. Measured over 90 days: the most expensive finished run used
 * 1,025 credits and the 99th percentile 1,017, so 3,000 is roughly 3x the worst real run.
 */
export const MAX_RUN_CREDITS = 3_000;

/**
 * Active working time for one background run, in minutes.
 *
 * Counted inside turns only, so a run waiting days on a human approval is not "slow". Measured over
 * 90 days: the longest finished run spent 18.7 minutes between its first and last metered call.
 */
export const MAX_RUN_ACTIVE_MINUTES = 45;

/**
 * The balance a run needs to start: about one turn. Runs are charged as they go, so this only stops
 * an empty organization from starting work it cannot pay for any of.
 */
export const MIN_CREDITS_TO_START = 100;

/**
 * Steps in one chat turn.
 *
 * High because a single turn can legitimately write an article, generate several images and place
 * them. maxDuration is the real backstop for wall-clock; this stops an infinite tool loop.
 */
export const CHAT_MAX_STEPS = 28;

/**
 * How long a chat turn runs in the request before it is promoted to a durable workflow
 * (chat/continue.ts). Checked at step boundaries, so the request itself never runs longer than this
 * plus one model call (capped at 10 minutes, inside the 800-second function limit). Below it a turn
 * pays nothing for durability; above it, it survives tab closes, deploys and crashes, has no time
 * cap, and Stop cancels it. Most questions finish well inside; articles and bulk edits do not.
 * Measured: a Workflow takes 1.5 to 3 seconds to start, too slow to pay on every message.
 */
export const CHAT_PROMOTE_AFTER_MS = 25_000;

/**
 * Token ceiling for one chat turn.
 *
 * Chat had no token budget at all: 28 steps x 32k output, with a context that grows every step,
 * against a route with no rate limit. That is the single largest uncapped cost surface in the
 * product. Enforced by stopping the turn, not by truncating an answer mid-sentence.
 */
export const CHAT_MAX_TOKENS = 400_000;

/** Nudges before giving up on a stalled model finishing its image embed + save. */
export const MAX_NUDGES = 2;

/** Same tool failing the same way this many turns running stops the run. Retrying never converges. */
export const MAX_REPEATED_TOOL_FAILURES = 3;

/** A saved draft scoring below this against its brief is sent back for a fix, capped so it cannot loop. */
export const QUALITY_FLOOR = 70;
export const MAX_QUALITY_NUDGES = 2;

/**
 * When a saved article is good enough to stop polishing: at the target score, or after this many
 * revision calls once it clears the floor. The playbook already said "stop at 75 or after two
 * rounds", and a production run still made five revision calls stuffing target terms until the
 * organization ran out of credits. A rule the model can ignore needs the loop behind it.
 */
export const QUALITY_TARGET = 75;
export const MAX_REVISION_CALLS = 3;

/**
 * Caps applied to EVERY tool result before it reaches the model (see core/tool-output.ts). A result
 * lands in the message array, which is re-sent on every later turn and written to
 * `agent_threads.state`, so one large scrape or a pipe's LIMIT 20000 is paid for repeatedly. Uncapped,
 * the largest `agent_messages.parts` row measured 801KB and the average thread state 33KB.
 */
export const TOOL_MAX_CHARS = 24_000;
export const TOOL_MAX_ROWS = 200;
/** Strings inside a row (a scraped body, an error page) are cut harder than the envelope itself. */
export const TOOL_MAX_FIELD_CHARS = 4_000;

/**
 * Turns of full tool output kept in the model's context (see core/transcript.ts).
 *
 * Older tool results are replaced by a short placeholder while their tool CALLS stay, so the model
 * still remembers what it did and what it learned from its own text, without re-paying for the raw
 * payload on every subsequent turn.
 */
export const TOOL_RESULT_RETENTION_TURNS = 3;
