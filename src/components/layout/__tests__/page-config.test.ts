import { describe, expect, it } from 'vitest';
import { getPageConfig, pageConfigResolvers } from '../page-config';

describe('page titles', () => {
  it('names community pages', () => {
    expect(getPageConfig('/ws').title).toBe('Home');
    expect(getPageConfig('/ws/ai-visibility/prompts')).toMatchObject({ title: 'Prompts', breadcrumb: [{ label: 'AI Visibility', href: '/ai-visibility/overview' }, 'Prompts'] });
    expect(getPageConfig('/ws/brand-brain').title).toBe('Brand Brain');
    expect(getPageConfig('/ws/nowhere').title).toBe('Page');
  });

  it('names paid pages once ee/client has registered them', async () => {
    await import('@edition/client');
    if (!pageConfigResolvers.list().length) return; // community build: ee/ absent
    expect(getPageConfig('/ws/content-agent').title).toBe('Content Agent');
    expect(getPageConfig('/ws/agents/all').title).toBe('Agents');
    expect(getPageConfig('/ws/agents/abc', 'Writer').title).toBe('Writer');
    expect(getPageConfig('/ws/grids/abc').title).toBe('Grid');
  }, 30_000); // loading the whole paid client is slow when the full suite runs at once
});
