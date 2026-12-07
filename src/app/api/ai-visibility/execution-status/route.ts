import { NextResponse } from 'next/server';
import { route } from '@/lib/route';

/**
 * GET /api/ai-visibility/execution-status?workspace_id=: whether the workspace has completed or failed
 * executions and how many prompts are enabled. Decides the first-run "data is being generated" banner.
 */
export const GET = route({}, async ({ db, workspaceId }) => {
  // Completed and failed are told apart because a failed run leaves a row but publishes no data:
  // "any execution" would hide the banner on a workspace whose whole first run failed.
  const [completedProbe, failedProbe, promptCountResult] = await Promise.all([
    db.from('ai_prompt_executions').select('id').eq('workspace_id', workspaceId).eq('status', 'completed').limit(1),
    db.from('ai_prompt_executions').select('id').eq('workspace_id', workspaceId).eq('status', 'failed').limit(1),
    db.from('ai_prompts').select('*', { count: 'exact', head: true }).eq('workspace_id', workspaceId).eq('enabled', true),
  ]);

  const hasCompletedExecution = (completedProbe.data?.length ?? 0) > 0;
  const hasFailedExecution = (failedProbe.data?.length ?? 0) > 0;
  return NextResponse.json({
    hasCompletedExecution,
    hasFailedExecution,
    enabledPromptCount: promptCountResult.count ?? 0,
    // For callers that only ask whether usable data exists.
    hasAnyExecution: hasCompletedExecution,
  }, { headers: { 'Cache-Control': 'private, no-store' } });
});
