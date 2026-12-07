import { describe, expect, it } from 'vitest';
import { getNavModes, navContributions, sectionItems } from '../nav-structure';

const ids = (sampleMode = false) =>
  getNavModes('/ws', { sampleMode }).map((m) => ({
    mode: m.id,
    items: [...m.topLevel.map((i) => i.id), ...m.sections.flatMap(sectionItems).map((i) => i.id)],
  }));

describe('sidebar navigation', () => {
  it('community edition: one mode with the analytics and Brand Brain', async () => {
    if (navContributions.list().length) return; // ee/client already loaded by another test file
    expect(ids()).toEqual([{ mode: 'analytics', items: ['home', 'organic-traffic', 'ai-visibility', 'ai-traffic', 'page-360', 'shopping', 'reporting', 'brand-settings'] }]);
  });

  it('with paid features: Content & Action, Audit, Research with sample data, and the Agent mode', async () => {
    await import('@edition/client');
    if (!navContributions.list().length) return; // community build: ee/ absent
    expect(ids()).toEqual([
      { mode: 'analytics', items: ['home', 'organic-traffic', 'ai-visibility', 'ai-traffic', 'page-360', 'shopping', 'reporting', 'content-agent', 'activation-agent', 'site-health', 'brand-settings'] },
      { mode: 'agent', items: ['skills', 'grids', 'documents', 'canvas', 'scheduled', 'brand-settings'] },
    ]);
    expect(ids(true)[0].items).toContain('seo-research');
  }, 30_000); // loading the whole paid client is slow when the full suite runs at once
});
