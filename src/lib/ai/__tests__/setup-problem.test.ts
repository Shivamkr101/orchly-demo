import { describe, expect, it } from 'vitest';
import { aiSetupProblem } from '../setup-problem';
import type { AiProvider } from '../provider';

const gateway: AiProvider = { kind: 'gateway' };
const openai: AiProvider = { kind: 'direct', vendors: ['openai'] };

describe('aiSetupProblem', () => {
  it('names Vercel AI Gateway when its credit has run out', () => {
    const err = Object.assign(new Error('Insufficient funds. Please add credits.'), { statusCode: 402 });
    expect(aiSetupProblem(err, gateway)).toMatch(/Vercel AI Gateway has no credit/);
  });

  it('finds the billing refusal inside a retry wrapper', () => {
    const last = Object.assign(new Error('You exceeded your current quota'), { statusCode: 429 });
    const retry = Object.assign(new Error('Failed after 3 attempts'), { lastError: last });
    expect(aiSetupProblem(retry, openai)).toMatch(/^OpenAI refused the request for billing/);
  });

  it('reports a refused key', () => {
    const err = Object.assign(new Error('Unauthorized'), { statusCode: 401 });
    expect(aiSetupProblem(err, openai)).toMatch(/^OpenAI refused this install's key/);
    expect(aiSetupProblem(Object.assign(new Error('x'), { name: 'GatewayAuthenticationError' }), gateway)).toMatch(/Vercel AI Gateway refused/);
  });

  it('leaves errors a retry may fix alone', () => {
    expect(aiSetupProblem(Object.assign(new Error('Rate limited'), { statusCode: 429 }), gateway)).toBeNull();
    expect(aiSetupProblem(new Error('socket hang up'), gateway)).toBeNull();
  });
});
