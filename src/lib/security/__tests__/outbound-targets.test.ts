import { describe, expect, it } from 'vitest';
import { assertSlackWebhookUrl, ghostSiteUrl, OutboundTargetError } from '../outbound-targets';

describe('assertSlackWebhookUrl', () => {
  it('accepts a Slack incoming webhook', () => {
    expect(assertSlackWebhookUrl('https://hooks.slack.com/services/T0/B0/xyz').hostname).toBe('hooks.slack.com');
  });

  it.each([
    'http://hooks.slack.com/services/x',
    'https://hooks.slack.com.evil.test/services/x',
    'https://evil.test/hooks.slack.com',
    'https://user:pw@hooks.slack.com/services/x',
    'https://hooks.slack.com:8443/services/x',
    'https://169.254.169.254/latest/meta-data',
    'not a url',
  ])('refuses %s', (url) => {
    expect(() => assertSlackWebhookUrl(url)).toThrow(OutboundTargetError);
  });
});

describe('ghostSiteUrl', () => {
  it('normalises an https site, keeping a subdirectory', () => {
    expect(ghostSiteUrl('https://blog.example.com/')).toBe('https://blog.example.com');
    expect(ghostSiteUrl('https://example.com/blog/')).toBe('https://example.com/blog');
  });

  it.each(['http://blog.example.com', 'https://u:p@blog.example.com', 'https://blog.example.com/?x=1', 'ftp://x', '', null])('refuses %s', (url) => {
    expect(() => ghostSiteUrl(url)).toThrow(OutboundTargetError);
  });
});
