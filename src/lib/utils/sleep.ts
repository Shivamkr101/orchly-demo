/** Resolves after `ms` milliseconds. For retry backoff and polling. */
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
