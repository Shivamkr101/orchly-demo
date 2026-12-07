/**
 * Limits shared by the prompt-tracking orchestrator and executor (orchestrator.ts, executor.ts).
 * The concurrency numbers are the Inngest plan's allowance; raise them with the plan.
 */
export const TRACKING = {
  /** Prompts read from the database per page. */
  ORCHESTRATOR_PAGE_SIZE: 100,
  /** Executors running at once across the account. */
  SINGLE_EXECUTOR_CONCURRENCY: 5,
  /** Executing steps one workspace may hold at once, so a big workspace cannot starve the rest. */
  PER_WORKSPACE_EXECUTOR_CONCURRENCY: 2,
  /** Engines a prompt is scanned on when it names none. */
  DEFAULT_MODELS: ['chatgpt'],
  /*
   * How many times one prompt-model may be attempted in a day before the day is given up on.
   *
   * There has to be a ceiling and it has to be small. Retrying until something works turns a broken
   * prompt into a queue that eats the account's concurrency; not retrying at all turns one expired
   * credential at midnight into a blank day for every customer. Four leaves room for a transient
   * outage to clear while capping a permanently broken prompt at four scrapes a day rather than the
   * 96 a 15-minute cron allows.
   *
   * Only failures the prompt is responsible for count towards it (see where attemptsToday is built in
   * orchestrator.ts): a ceiling that counted our own expired credential would punish the customers an
   * outage hit hardest.
   */
  MAX_ATTEMPTS_PER_DAY: 4,
} as const;
