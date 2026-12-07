// The Tinybird copy pipes that run on a schedule (COPY_SCHEDULE), as Inngest cron jobs for installs
// on plain ClickHouse. Registered only when CLICKHOUSE_URL is set (functions.ts): Tinybird runs
// its own schedules. page_daily_copy builds Pages' page_daily, so these are community functions.
import { runCopy } from '@/lib/analytics/copies';
import { SCHEDULED_COPIES } from '@/lib/analytics/pipe-registry.generated';
import { inngest } from './client';

export const analyticsCopyFunctions = SCHEDULED_COPIES.map((copy) =>
  inngest.createFunction(
    { id: `analytics-copy-${copy.name.replace(/_/g, '-')}`, name: `Analytics copy ${copy.name}`, concurrency: { limit: 1 } },
    // Tinybird schedules are cron in UTC.
    { cron: `TZ=UTC ${copy.schedule}` },
    async ({ step }) => step.run('copy', () => runCopy(copy.name)),
  ),
);
