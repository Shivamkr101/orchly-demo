import { describe, expect, it, vi } from 'vitest';
import { createLogger, type LogLevel } from '../log';

function capture(opts: { level?: LogLevel; format?: 'json' | 'pretty' } = {}) {
  const lines: { level: LogLevel; line: string }[] = [];
  const reports: { error: unknown; context: Record<string, unknown> }[] = [];
  const logger = createLogger({}, {
    format: opts.format ?? 'json',
    level: opts.level ?? 'debug',
    sink: (level, line) => lines.push({ level, line }),
    capture: (error, context) => { reports.push({ error, context }); },
  });
  const json = () => lines.map((l) => JSON.parse(l.line));
  return { logger, lines, reports, json };
}

describe('log: JSON shape', () => {
  it('writes one JSON object per call with level, time, msg and fields', () => {
    const { logger, json } = capture();
    logger.info('synced', { rows: 12, site: 'example.com' });
    const [rec] = json();
    expect(rec).toMatchObject({ level: 'info', msg: 'synced', rows: 12, site: 'example.com' });
    expect(new Date(rec.time).toISOString()).toBe(rec.time);
  });

  it('carries child context into every line, and a grandchild adds to it', () => {
    const { logger, json } = capture();
    const child = logger.child({ route: 'gsc-sync', workspace_id: 'ws-1' });
    child.child({ run_id: 'run-9' }).warn('slow');
    expect(json()[0]).toMatchObject({ level: 'warn', msg: 'slow', route: 'gsc-sync', workspace_id: 'ws-1', run_id: 'run-9' });
  });

  it('serializes an error with name, message and stack', () => {
    const { logger, json } = capture();
    logger.error('publish failed', new TypeError('bad slug'));
    const rec = json()[0];
    expect(rec.level).toBe('error');
    expect(rec.err).toMatchObject({ name: 'TypeError', message: 'bad slug' });
    expect(typeof rec.err.stack).toBe('string');
  });

  it('respects the level floor', () => {
    const { logger, lines } = capture({ level: 'warn' });
    logger.debug('a');
    logger.info('b');
    logger.warn('c');
    expect(lines.map((l) => l.line)).toHaveLength(1);
  });

  it('survives cycles, bigints and functions', () => {
    const { logger, json } = capture();
    const a: Record<string, unknown> = { n: BigInt(1), fn: () => 1 };
    a.self = a;
    logger.info('odd', { a });
    expect(json()[0].a).toEqual({ n: '1', self: '[circular]' });
  });

  it('pretty format is one readable line with the context tags', () => {
    const { logger, lines } = capture({ format: 'pretty' });
    logger.child({ route: 'brightdata' }).info('scrape done', { ms: 40 });
    expect(lines[0].line).toMatch(/INFO +\[brightdata\] scrape done \{"ms":40\}$/);
  });
});

describe('log: redaction', () => {
  it('masks values under secret-looking keys, at any depth', () => {
    const { logger, json } = capture();
    logger.info('config', { api_key: 'abc', nested: { accessToken: 'xyz', password: 'p' }, tokens_used: 42 });
    const rec = json()[0];
    expect(rec.api_key).toBe('[redacted]');
    expect(rec.nested).toEqual({ accessToken: '[redacted]', password: '[redacted]' });
    // Token counts are usage, not credentials.
    expect(rec.tokens_used).toBe(42);
  });

  it('masks secrets by shape inside strings, the message, and error messages', () => {
    const { logger, json } = capture();
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop';
    logger.error(`call failed for bob@example.com with Bearer ${'x'.repeat(20)}`, new Error(`upstream said ${jwt}`), {
      url: 'https://user:hunter2@host.example/path',
      note: 'key sk-abcdefghijklmnopqrstu leaked',
    });
    const line = JSON.stringify(json()[0]);
    expect(line).not.toContain('bob@example.com');
    expect(line).not.toContain('x'.repeat(20));
    expect(line).not.toContain(jwt);
    expect(line).not.toContain('hunter2');
    expect(line).not.toContain('sk-abcdefghijklmnopqrstu');
  });
});

describe('log: error reporting', () => {
  it('reports an error-level call once per error object, with its context', () => {
    const { logger, reports } = capture();
    const err = new Error('boom');
    const scoped = logger.child({ route: 'billing', workspace_id: 'ws-2', run_id: 'r-1' });
    scoped.error('checkout failed', err);
    scoped.error('checkout failed again', err);
    expect(reports).toHaveLength(1);
    expect(reports[0].error).toBe(err);
    expect(reports[0].context).toMatchObject({ source: 'billing', workspaceId: 'ws-2', run_id: 'r-1', log_message: 'checkout failed' });
  });

  it('does not report below error level', () => {
    const { logger, reports } = capture();
    logger.warn('meh', { err: new Error('x') });
    expect(reports).toHaveLength(0);
  });

  it('never throws when the reporter or sink throws', () => {
    const logger = createLogger({}, {
      format: 'json',
      level: 'debug',
      sink: () => { throw new Error('sink down'); },
      capture: vi.fn(() => { throw new Error('reporter down'); }),
    });
    expect(() => logger.error('x', new Error('y'))).not.toThrow();
    expect(() => logger.info('x')).not.toThrow();
  });
});
