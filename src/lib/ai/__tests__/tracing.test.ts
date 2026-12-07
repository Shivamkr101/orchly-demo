/**
 * Agent tools report failure as a result, `{ ok: false, error }`, which the AI SDK treats as a
 * successful call. These guard that the trace still records it as a failed span, which is what
 * PostHog's Errors tab reads, and that a successful tool stays successful.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { trace, SpanStatusCode } from '@opentelemetry/api';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { generateText, tool, isStepCount } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';

const exporter = new InMemorySpanExporter();

let agentTracing: typeof import('../tracing').agentTracing;
beforeAll(async () => {
  trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }));
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
  ({ agentTracing } = await import('../tracing'));
});

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 2, text: 2, reasoning: 0 } };

async function runTool(result: unknown) {
  exporter.reset();
  let call = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async () => (call++ === 0
      ? { content: [{ type: 'tool-call', toolCallId: 't1', toolName: 'lookup', input: '{}' }], finishReason: { unified: 'tool-calls', raw: undefined }, usage, warnings: [] }
      : { content: [{ type: 'text', text: 'done' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] }) as any,
  });
  const out = await generateText({
    model,
    prompt: 'go',
    tools: { lookup: tool({ inputSchema: z.object({}), execute: async () => result }) },
    stopWhen: isStepCount(2),
    telemetry: { integrations: agentTracing },
  } as any);
  const span = exporter.getFinishedSpans().find((s) => s.name.includes('lookup'));
  return { out, span };
}

describe('agent tracing', () => {
  it('records a tool that answered { ok: false } as a failed span', async () => {
    const { out, span } = await runTool({ ok: false, error: 'Bing token expired' });
    expect(span?.status.code).toBe(SpanStatusCode.ERROR);
    expect(span?.status.message).toBe('lookup: Bing token expired');
    // The model still saw the result as it was.
    expect(out.steps[0].toolResults[0]).toMatchObject({ output: { ok: false, error: 'Bing token expired' } });
  });

  it('leaves a successful tool successful', async () => {
    const { span } = await runTool({ ok: true, data: 1 });
    expect(span).toBeDefined();
    expect(span?.status.code).not.toBe(SpanStatusCode.ERROR);
  });
});
