/**
 * Read every row of a query, a page at a time. PostgREST silently caps a select at max-rows (1,000
 * here), so a scheduler selecting "all sites" would never see the rest. The caller must give a stable
 * ORDER BY or rows can shift between pages. `maxRows` is a runaway backstop: hitting it throws rather
 * than returning a quietly truncated list.
 */
const PAGE_SIZE = 1000;

export async function fetchAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  { pageSize = PAGE_SIZE, maxRows = 100_000 }: { pageSize?: number; maxRows?: number } = {},
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    if (from >= maxRows) throw new Error(`fetchAllPages: more than ${maxRows} rows; refusing to guess`);
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}
