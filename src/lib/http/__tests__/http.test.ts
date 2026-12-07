import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorText, getJson, HttpError, sendJson } from '..';

afterEach(() => vi.unstubAllGlobals());

describe('http', () => {
  it('returns the JSON answer and sends JSON bodies', async () => {
    const calls: RequestInit[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      calls.push(init);
      return Response.json({ ok: 1 });
    });
    await expect(getJson('/api/x', { fresh: true })).resolves.toEqual({ ok: 1 });
    await expect(sendJson('/api/x', { a: 1 }, { method: 'PATCH' })).resolves.toEqual({ ok: 1 });
    expect(calls[0].cache).toBe('no-store');
    expect(calls[1]).toMatchObject({ method: 'PATCH', body: '{"a":1}' });
  });

  it("throws the route's error text with the status", async () => {
    vi.stubGlobal('fetch', async (url: string) =>
      url.endsWith('/named') ? Response.json({ error: 'No site under audit' }, { status: 404 }) : new Response('oops', { status: 502 }));
    const named = await getJson('/api/named').catch((e: unknown) => e);
    expect(named).toBeInstanceOf(HttpError);
    expect(named).toMatchObject({ message: 'No site under audit', status: 404 });
    await expect(getJson('/api/plain')).rejects.toMatchObject({ message: 'Request failed (502)', status: 502 });
  });

  it('reads every error shape the routes send', () => {
    expect(errorText({ error: { code: 'not_found', message: 'No such page' } })).toBe('No such page');
    expect(errorText({ error: 'rate_limited', message: 'Try again in 5s.' })).toBe('Try again in 5s.');
    expect(errorText({ error: 'Bad input' })).toBe('Bad input');
    expect(errorText(null)).toBeNull();
  });
});
