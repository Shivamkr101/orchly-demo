import { describe, it, expect, vi, beforeEach } from 'vitest';

const capture = vi.fn();
const fake = { __loaded: false, capture };
vi.mock('posthog-js', () => ({ default: fake }));

describe('reportViewTiming', () => {
  beforeEach(() => {
    vi.resetModules();
    capture.mockClear();
    fake.__loaded = false;
    (globalThis as unknown as { window: object }).window = {};
  });

  it('keeps a view reportable when it paints before PostHog is ready', async () => {
    const { reportViewTiming } = await import('../view-timing');

    reportViewTiming({ view: 'ai-traffic-overview', source: 'persisted', ms: 12 });
    expect(capture).not.toHaveBeenCalled();

    fake.__loaded = true;
    reportViewTiming({ view: 'ai-traffic-overview', source: 'network', ms: 340.6 });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith('view_timing', { view: 'ai-traffic-overview', source: 'network', ms: 341 });
  });

  it('reports each view once per page load', async () => {
    const { reportViewTiming } = await import('../view-timing');
    fake.__loaded = true;

    reportViewTiming({ view: 'site-health-overview', source: 'memory', ms: 20 });
    reportViewTiming({ view: 'site-health-overview', source: 'memory', ms: 25 });
    reportViewTiming({ view: 'page-360', source: 'network', ms: 400 });

    expect(capture).toHaveBeenCalledTimes(2);
  });
});
