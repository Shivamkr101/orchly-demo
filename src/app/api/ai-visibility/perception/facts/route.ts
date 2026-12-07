import { route } from '@/lib/route';
import { envelope, rangeFrom } from '@/lib/perception/api';
import { factCheck } from '@/lib/perception/queries';

const VERDICTS = new Set(['contradicted', 'supported', 'unrelated', 'dismissed']);

/** Fact check: accuracy (total + weekly), claims (filterable), and every checkable fact with its tally. */
export const GET = route({ cache: true }, async ({ req, db, workspaceId }) => {
  const sp = req.nextUrl.searchParams;
  const verdict = sp.get('verdict') ?? undefined;
  return envelope(await factCheck(db, workspaceId, rangeFrom(sp), {
    verdict: verdict && VERDICTS.has(verdict) ? verdict : undefined,
    search: sp.get('search')?.trim() || undefined,
    limit: Math.min(Number(sp.get('limit') ?? 100) || 100, 200),
    offset: Math.max(Number(sp.get('offset') ?? 0) || 0, 0),
  }));
});
