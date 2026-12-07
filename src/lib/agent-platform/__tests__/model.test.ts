import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentModelCall } from '../model';

const base = { feature: 'agent-run' as const, workspaceId: 'ws' };

describe('agentModelCall thinking display', () => {
  beforeEach(() => vi.stubEnv('AI_GATEWAY_API_KEY', 'test'));
  afterEach(() => vi.unstubAllEnvs());

  // Omitted thinking streams no text, which the first-chunk deadline reads as a dead connection.
  it('asks Claude for summarized thinking in background runs, not only in chat', () => {
    for (const surface of ['run', 'chat'] as const) {
      const call = agentModelCall('anthropic/claude-sonnet-5', { ...base, surface });
      expect(call.providerOptions.anthropic?.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    }
  });

  it('sends no Anthropic options to other providers', () => {
    const call = agentModelCall('openai/gpt-5.6-terra', { ...base, surface: 'run' });
    expect(call.providerOptions.anthropic).toBeUndefined();
  });
});
