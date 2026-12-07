import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWithRetry } from '../retry';

vi.mock('@/lib/utils/sleep', () => ({ sleep: vi.fn(async () => {}) }));
const { sleep } = await import('@/lib/utils/sleep');

const answer = (status: number, headers: Record<string, string> = {}) => new Response(null, { status, headers });

function sender(...statuses: Response[]) {
  const send = vi.fn(async () => statuses.shift() ?? answer(200));
  return send;
}

afterEach(() => vi.mocked(sleep).mockClear());

describe('fetchWithRetry', () => {
  it('returns the first answer that is not transient', async () => {
    const send = sender(answer(503), answer(429), answer(200));
    expect((await fetchWithRetry(send)).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(3);
    expect(vi.mocked(sleep).mock.calls.map(([ms]) => ms)).toEqual([1000, 2000]);
  });

  it('does not resend a client error', async () => {
    const send = sender(answer(404));
    expect((await fetchWithRetry(send)).status).toBe(404);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('gives up after its retries with the last answer', async () => {
    const send = sender(answer(500), answer(500), answer(500));
    expect((await fetchWithRetry(send, { retries: 2 })).status).toBe(500);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('waits as long as Retry-After asks, and stops when that is too long', async () => {
    const send = sender(answer(429, { 'retry-after': '3' }), answer(429, { 'retry-after': '120' }), answer(200));
    expect((await fetchWithRetry(send)).status).toBe(429);
    expect(vi.mocked(sleep).mock.calls.map(([ms]) => ms)).toEqual([3000]);
  });

  it('retries only the statuses it is told to', async () => {
    const send = sender(answer(500));
    expect((await fetchWithRetry(send, { retryOn: (s) => s === 429 })).status).toBe(500);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
