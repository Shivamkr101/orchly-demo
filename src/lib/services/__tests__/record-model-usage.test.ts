/**
 * Every generation an AI SDK call makes is its own charge, and has to become its own usage_events
 * row with the exact cost AI Gateway returned for it.
 *
 * The failure these guard against has happened before: a 28-step chat turn recorded as one row, from
 * the top-level usage and the last step's id, billing one generation and silently dropping the rest.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { recordModelUsage } from '../ai-usage-logger';

vi.mock('@/lib/ai/analytics-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/analytics-context')>()),
  workspaceLabel: async () => ({ workspaceName: 'Acme', organizationId: 'org-1', organizationName: 'Acme Inc' }),
}));

const inserted: any[] = [];
const db = {
  from: () => ({
    insert: (row: any) => {
      inserted.push(row);
      return { select: () => ({ single: async () => ({ data: { id: `ev-${inserted.length}` }, error: null }) }) };
    },
  }),
  rpc: vi.fn().mockResolvedValue({ error: null }),
} as any;

const entry = {
  organization_id: 'org-1',
  workspace_id: 'ws-1',
  feature: 'agent-run' as const,
  action_type: 'chat-completion',
  model: 'anthropic/claude-sonnet-5',
  run_id: 'run-1',
};

/** One step as the AI SDK reports it after a Gateway call. */
const step = (o: { cost: string; id: string; input: number; cached: number; output: number; at: number; tools?: string[] }) => ({
  usage: {
    inputTokens: o.input,
    outputTokens: o.output,
    totalTokens: o.input + o.output,
    inputTokenDetails: { cacheReadTokens: o.cached, cacheWriteTokens: 0, noCacheTokens: o.input - o.cached },
    outputTokenDetails: { reasoningTokens: 0 },
  },
  providerMetadata: { gateway: { cost: o.cost, generationId: o.id } },
  response: { timestamp: new Date(o.at) },
  toolCalls: (o.tools ?? []).map((toolName) => ({ toolName })),
});

beforeEach(() => {
  inserted.length = 0;
});

describe('recordModelUsage', () => {
  it('writes one row per generation, each with its own exact cost and receipt', async () => {
    const result = {
      steps: [
        step({ cost: '0.0712', id: 'gen_a', input: 35_400, cached: 0, output: 540, at: 1_000_004_000, tools: ['get_gsc_data'] }),
        step({ cost: '0.0061', id: 'gen_b', input: 36_100, cached: 35_400, output: 220, at: 1_000_009_000 }),
      ],
    };
    const out = await recordModelUsage(db, result, { ...entry, started_at: 1_000_000_000 });

    expect(out.generations).toBe(2);
    expect(out.totalTokens).toBe(35_940 + 36_320);
    expect(inserted.map((r) => r.cost_usd)).toEqual([0.0712, 0.0061]);
    expect(inserted.map((r) => r.generation_id)).toEqual(['gen_a', 'gen_b']);
    expect(inserted.every((r) => r.cost_source === 'vendor' && r.provider === 'gateway')).toBe(true);
    // The cache hit rate is read from these two columns.
    expect(inserted[1].cached_input_tokens).toBe(35_400);
    expect(inserted[1].input_tokens).toBe(36_100);
    // Each generation's own latency, not the turn's.
    expect(inserted.map((r) => r.duration_ms)).toEqual([4_000, 5_000]);
    expect(inserted[0].request_metadata.tool_calls).toEqual(['get_gsc_data']);
  });

  it('records a generation that came back without a cost as unknown, never as zero', async () => {
    await recordModelUsage(db, { steps: [{ ...step({ cost: '0', id: 'g', input: 10, cached: 0, output: 1, at: 1 }), providerMetadata: {} }] }, entry);
    expect(inserted[0].cost_usd).toBeNull();
    expect(inserted[0].cost_source).toBe('unknown');
  });

  it('treats a call without steps (an embedding) as one generation', async () => {
    await recordModelUsage(db, { usage: { tokens: 812 }, providerMetadata: { gateway: { cost: '0.0000162', generationId: 'gen_e' } } }, { ...entry, feature: 'page-embeddings', model: 'openai/text-embedding-3-small' });
    expect(inserted).toHaveLength(1);
    expect(inserted[0].input_tokens).toBe(812);
    expect(inserted[0].cost_usd).toBe(0.0000162);
  });

  describe('PostHog', () => {
    const sent: any[] = [];
    beforeEach(() => {
      sent.length = 0;
      vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
      vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
        sent.push(JSON.parse(init.body));
        return { ok: true } as any;
      }));
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    });

    it('sends each background generation with its exact cost, in one batch', async () => {
      const result = { steps: [step({ cost: '0.0012', id: 'gen_x', input: 1500, cached: 0, output: 800, at: 2 })] };
      await recordModelUsage(db, result, { ...entry, feature: 'prompt-tracking-detection', run_id: null, model: 'google/gemini-3.1-flash-lite' });
      expect(sent).toHaveLength(1);
      const [ev] = sent[0].batch;
      expect(ev.event).toBe('$ai_generation');
      expect(ev.distinct_id).toBe('workspace:ws-1');
      expect(ev.properties).toMatchObject({
        $ai_model: 'google/gemini-3.1-flash-lite',
        $ai_provider: 'google',
        $ai_total_cost_usd: 0.0012,
        $ai_input_tokens: 1500,
        $ai_output_tokens: 800,
        feature: 'prompt-tracking-detection',
        feature_label: 'Brand detection',
        feature_area: 'visibility',
        triggered_by: 'background',
        workspace_id: 'ws-1',
        workspace_name: 'Acme',
        organization_name: 'Acme Inc',
        $set: { name: 'Acme (workspace)', is_workspace: true },
      });
    });

    it('sends an agent feature that was not traced (a tool-call repair)', async () => {
      await recordModelUsage(db, { steps: [step({ cost: '0.01', id: 'g', input: 10, cached: 0, output: 1, at: 1 })] }, entry);
      expect(sent).toHaveLength(1);
    });

    it('skips calls the agent loops already traced, which would count twice', async () => {
      await recordModelUsage(db, { steps: [step({ cost: '0.01', id: 'g', input: 10, cached: 0, output: 1, at: 1 })] }, { ...entry, traced: true });
      expect(sent).toHaveLength(0);
      expect(inserted).toHaveLength(1);
    });

    it('never fails the call when PostHog is down', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
      await expect(recordModelUsage(db, { usage: { tokens: 5 }, providerMetadata: {} }, { ...entry, feature: 'page-embeddings' })).resolves.toMatchObject({ generations: 1 });
    });
  });
});
