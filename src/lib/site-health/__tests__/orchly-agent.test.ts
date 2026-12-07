import { describe, expect, it } from 'vitest';
import { USER_AGENT, USER_AGENT_PLAIN, orchlyUserAgent, withOrchlyAgent } from '../fetch';

type R = { status: number | null; timedOut: boolean };
const dropped = (r: R) => r.status === null && !r.timedOut;

describe('withOrchlyAgent', () => {
  it('sends the standard user agent and stops there when the host answers', async () => {
    const seen: string[] = [];
    const r = await withOrchlyAgent('https://answers.example/', async (ua) => { seen.push(ua); return { status: 200, timedOut: false }; }, dropped);
    expect(r.status).toBe(200);
    expect(seen).toEqual([USER_AGENT]);
  });

  it('retries in the plain form when the host drops the connection, and remembers the host', async () => {
    const seen: string[] = [];
    const attempt = async (ua: string): Promise<R> => { seen.push(ua); return ua === USER_AGENT ? { status: null, timedOut: false } : { status: 200, timedOut: false }; };
    const r = await withOrchlyAgent('https://drops.example/a', attempt, dropped);
    expect(r.status).toBe(200);
    expect(seen).toEqual([USER_AGENT, USER_AGENT_PLAIN]);
    expect(orchlyUserAgent('https://www.drops.example/b')).toBe(USER_AGENT_PLAIN);
    seen.length = 0;
    await withOrchlyAgent('https://drops.example/c', attempt, dropped);
    expect(seen).toEqual([USER_AGENT_PLAIN]);
  });

  it('does not retry a timeout, and keeps the first result when the plain form fails too', async () => {
    const seen: string[] = [];
    const slow = await withOrchlyAgent('https://slow.example/', async (ua) => { seen.push(ua); return { status: null, timedOut: true }; }, dropped);
    expect(slow.timedOut).toBe(true);
    expect(seen).toEqual([USER_AGENT]);

    const down = await withOrchlyAgent('https://down.example/', async () => ({ status: null, timedOut: false }), dropped);
    expect(down.status).toBeNull();
    expect(orchlyUserAgent('https://down.example/')).toBe(USER_AGENT);
  });
});
