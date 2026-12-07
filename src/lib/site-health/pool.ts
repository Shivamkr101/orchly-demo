/**
 * Bounded parallelism.
 *
 * Not `Promise.all` over the work list: 96,000 concurrent fetches would open 96,000 sockets and be
 * indistinguishable from an attack on the customer's origin. Not serial either: serially a 280-URL
 * site takes twenty minutes.
 *
 * A worker that throws does not stop the others. One URL failing is a missing snapshot, and a
 * missing snapshot is not a finding about the customer's site.
 */
export async function pool<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
  onError?: (item: T, err: unknown) => void,
): Promise<(R | null)[]> {
  const results: (R | null)[] = new Array(items.length).fill(null);
  let cursor = 0;

  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const i = cursor;
      cursor += 1;
      if (i >= items.length) return;
      try {
        results[i] = await worker(items[i]!, i);
      } catch (err) {
        onError?.(items[i]!, err);
      }
    }
  });

  await Promise.all(runners);
  return results;
}
