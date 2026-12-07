import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { envelope } from '@/lib/perception/api';
import { queryPipe } from '@/lib/tinybird/query';
import { ingest } from '@/lib/analytics/write';
import { toTbDateTime } from '@/lib/tinybird/events';
import { bumpPerceptionVersion, trackedBrands } from '@/lib/perception/queries';

/** The perception_statements_list columns a verdict copies. */
interface StatementRow { statement_id: string; answer_id: string; fact_id: string | null }

const VERDICTS = new Set(['supported', 'contradicted', 'dismissed']);

/**
 * The user's verdict on a claim ("this is not wrong", or "this is wrong"). Stored by the claim's
 * wording, so it applies to every past instance now and to the same wording in future answers.
 */
export const POST = route({
  body: z.object({ claim_key: z.unknown(), verdict: z.unknown(), fact_id: z.unknown() }),
}, async ({ body, db, workspaceId, userId }) => {
  const claimKey = String(body.claim_key ?? '');
  const verdict = String(body.verdict ?? '');
  if (!/^[0-9a-f]{24}$/.test(claimKey)) throw new RouteError(400, 'claim_key is not valid');
  if (!VERDICTS.has(verdict)) throw new RouteError(400, 'verdict must be supported, contradicted or dismissed');
  const own = (await trackedBrands(db, workspaceId)).find((b) => b.isOwn);
  if (!own) throw new RouteError(400, 'No own brand');
  const factId = typeof body.fact_id === 'string' ? body.fact_id : null;
  const { error } = await db.from('perception_claim_overrides').upsert(
    { workspace_id: workspaceId, claim_key: claimKey, verdict, fact_id: factId, created_by: userId },
    { onConflict: 'workspace_id,claim_key' },
  );
  if (error) throw new Error(error.message);

  const rows = await queryPipe<StatementRow>('perception_statements_list', { workspace_id: workspaceId, kind: 'claim', brand_id: own.id, claim_key: claimKey, limit: 1000 });
  const version = Date.now();
  const et = toTbDateTime(new Date());
  await ingest('perception_verdicts', rows.map((r) => ({
    workspace_id: workspaceId, statement_id: r.statement_id, answer_id: r.answer_id, brand_id: own.id,
    claim_key: claimKey, fact_id: factId ?? r.fact_id ?? '', verdict, origin: 'user', event_time: et, version,
  })));
  await bumpPerceptionVersion(workspaceId);
  return envelope({ updated: rows.length, verdict });
});
