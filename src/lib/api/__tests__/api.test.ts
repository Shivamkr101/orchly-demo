import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { coerceQuery } from '../coerce';
import { bucketShape, consume } from '../ratelimit';
import { encodeField, decodeField } from '../usage';
import { goneFor } from '../gone';
import { normalisePlatforms } from '../params';

describe('coerceQuery', () => {
  const schema = z.object({
    limit: z.number().int().optional(),
    enabled: z.boolean().optional(),
    ids: z.array(z.string()).optional(),
    nums: z.array(z.number()).optional(),
    filters: z.array(z.object({ field: z.string() })).optional(),
    name: z.string().optional(),
  });

  it('converts query strings to the declared types', () => {
    expect(coerceQuery(schema, { limit: '50', enabled: 'false', ids: 'a, b,,c', nums: '1,2', name: '42' })).toEqual({
      limit: 50, enabled: false, ids: ['a', 'b', 'c'], nums: [1, 2], name: '42',
    });
  });

  it('parses a JSON array given in the query string', () => {
    expect(coerceQuery(schema, { filters: '[{"field":"clicks"}]' })).toEqual({ filters: [{ field: 'clicks' }] });
  });

  it('leaves values it cannot convert for validation to reject', () => {
    expect(coerceQuery(schema, { limit: 'many' })).toEqual({ limit: 'many' });
    expect(schema.safeParse(coerceQuery(schema, { limit: 'many' })).success).toBe(false);
  });
});

describe('rate limit sizing', () => {
  it('never allows more than the plan per hour (the old refill allowed 3,600 on a 60/hour plan)', () => {
    for (const hourly of [60, 250, 1000, 5000, 20000]) {
      const { refillPerMinute, burst } = bucketShape(hourly);
      // Worst case over an hour: a full bucket plus an hour of refill.
      expect(refillPerMinute * 60).toBeLessThanOrEqual(hourly + 60);
      expect(burst).toBeLessThanOrEqual(Math.max(10, hourly / 10));
    }
  });

  it('falls back to a local bucket without Redis and refuses once empty', async () => {
    const id = `test:${Math.random()}`;
    const { burst } = bucketShape(60);
    const results = [];
    for (let i = 0; i < burst + 2; i++) results.push(await consume(id, 60, 1));
    expect(results.slice(0, burst).every((r) => r.ok)).toBe(true);
    expect(results[burst].ok).toBe(false);
    expect(results[burst].reset).toBeGreaterThan(Date.now());
  });

  it('charges the endpoint cost', async () => {
    const id = `test:${Math.random()}`;
    const { burst } = bucketShape(60);
    expect((await consume(id, 60, burst)).ok).toBe(true);
    expect((await consume(id, 60, 1)).ok).toBe(false);
  });
});

describe('usage fields', () => {
  it('round-trips, including routes that contain the separator', () => {
    const f = { organizationId: 'o', workspaceId: null, apiKeyId: 'k', surface: 'mcp' as const, route: 'a|b' };
    expect(decodeField(encodeField(f))).toEqual(f);
  });
  it('rejects garbage', () => {
    expect(decodeField('nope')).toBeNull();
  });
});

describe('moved endpoints', () => {
  it('points old paths at their replacement', () => {
    expect(goneFor('GET', '/visibility/kpis')?.successor).toContain('/v1/ai-visibility/overview');
    expect(goneFor('POST', '/tasks/abc/run')?.successor).toContain('/v1/board/run');
    expect(goneFor('GET', '/organic/gsc/kpis')?.successor).toContain('search-console');
  });
  it('does not claim paths that still exist', () => {
    expect(goneFor('GET', '/prompts')).toBeNull();
    expect(goneFor('GET', '/ai-traffic/kpis')).toBeNull();
    expect(goneFor('GET', '/pages')).toBeNull();
  });
});

describe('platform filter', () => {
  it('maps the ids the first API documented to the real ones and drops unknowns', () => {
    expect(normalisePlatforms('google_ai_overview,chatgpt,copilot')).toEqual(['google-ai-overview', 'chatgpt']);
    expect(normalisePlatforms('all')).toEqual([]);
  });
});
