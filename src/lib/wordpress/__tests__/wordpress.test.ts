import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { buildPluginZip, readmeToHtml, readPluginMeta, sha256Hex } from '../../../../scripts/codegen/wordpress-plugin.mjs';
import { pluginEndpoint } from '../client';
import { generatePluginKey, isOnSite, isPluginKeyFormat, normalizeSite } from '../connection';
import { isPrivateAddress } from '../network';
import { compareVersions, pluginPackage, readPluginMeta as shippedMeta } from '../package';
import { detectPlatformFromUtm, pluginTrackingRules } from '@/lib/ai-traffic/patterns';
import { bareHost } from '@/lib/url';

describe('pluginEndpoint', () => {
  it('joins paths onto a pretty-permalink REST URL', () => {
    expect(pluginEndpoint('https://example.com/wp-json/orchly/v2/', 'content/resolve', { url: 'https://example.com/a/' }))
      .toBe('https://example.com/wp-json/orchly/v2/content/resolve?url=https%3A%2F%2Fexample.com%2Fa%2F');
  });

  it('adds a missing trailing slash rather than dropping the last segment', () => {
    expect(pluginEndpoint('https://example.com/wp-json/orchly/v2', '/status')).toBe('https://example.com/wp-json/orchly/v2/status');
  });

  it('extends rest_route when permalinks are plain', () => {
    const url = new URL(pluginEndpoint('https://example.com/?rest_route=/orchly/v2/', 'content/12', { include: 'content' }));
    expect(url.searchParams.get('rest_route')).toBe('/orchly/v2/content/12');
    expect(url.searchParams.get('include')).toBe('content');
  });

  it('works for WordPress in a subdirectory', () => {
    expect(pluginEndpoint('https://example.com/blog/wp-json/orchly/v2/', 'status')).toBe('https://example.com/blog/wp-json/orchly/v2/status');
  });

  it('omits empty query values', () => {
    expect(pluginEndpoint('https://example.com/wp-json/orchly/v2/', 'terms', { taxonomy: 'category', search: '' }))
      .toBe('https://example.com/wp-json/orchly/v2/terms?taxonomy=category');
  });
});

describe('site identity', () => {
  it('normalizes the way the plugin does', () => {
    expect(normalizeSite('https://www.Example.com/Blog/')).toBe('example.com/blog');
    expect(normalizeSite('http://example.com')).toBe('example.com');
    expect(normalizeSite('https://example.com:8443/')).toBe('example.com:8443');
    expect(normalizeSite('example.com')).toBe('example.com');
  });

  it('treats www and bare hosts as the same site', () => {
    expect(bareHost('https://www.salesfactor.ca/x')).toBe('salesfactor.ca');
    expect(isOnSite({ siteUrl: 'https://salesfactor.ca/' }, 'https://www.salesfactor.ca/pricing/')).toBe(true);
    expect(isOnSite({ siteUrl: 'https://salesfactor.ca/' }, 'https://other.ca/pricing/')).toBe(false);
    expect(isOnSite({ siteUrl: null }, 'https://salesfactor.ca/')).toBe(false);
  });
});

describe('plugin keys', () => {
  it('generates keys the plugin accepts', () => {
    const key = generatePluginKey();
    expect(isPluginKeyFormat(key)).toBe(true);
    expect(key).toMatch(/^orchly_wp_[A-Za-z0-9_-]{20,128}$/);
    expect(generatePluginKey()).not.toBe(key);
  });

  it('accepts keys from the old generator and rejects other keys', () => {
    expect(isPluginKeyFormat('orchly_wp_AbCdEfGhIjKlMnOpQrStUvWxYz012345')).toBe(true);
    expect(isPluginKeyFormat('obk_live_something')).toBe(false);
    expect(isPluginKeyFormat('orchly_wp_short')).toBe(false);
    expect(isPluginKeyFormat(null)).toBe(false);
  });
});

describe('isPrivateAddress', () => {
  it('flags private, loopback and link-local ranges', () => {
    for (const ip of ['10.0.0.1', '127.0.0.1', '172.16.5.4', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });

  it('allows public addresses', () => {
    for (const ip of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '104.16.0.1', '2606:4700::1111']) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });
});

describe('package helpers', () => {
  it('compares versions numerically', () => {
    expect(compareVersions('4.0.1', '4.0.0')).toBeGreaterThan(0);
    expect(compareVersions('4.10.0', '4.9.9')).toBeGreaterThan(0);
    expect(compareVersions('4.0', '4.0.0')).toBe(0);
    expect(compareVersions('3.0.0', '4.0.0')).toBeLessThan(0);
  });

  it('renders readme sections safely', () => {
    const html = readmeToHtml('= 4.0.0 =\n* **Rebuilt** <script>\n* Second');
    expect(html).toContain('<h4>4.0.0</h4>');
    expect(html).toContain('<li><strong>Rebuilt</strong> &lt;script&gt;</li>');
    expect(html).not.toContain('<script>');
  });
});

describe('plugin package', () => {
  const dir = path.join(__dirname, '../../../../wordpress-plugin');

  it('builds the same bytes from the same files', async () => {
    expect(sha256Hex(await buildPluginZip(dir))).toBe(sha256Hex(await buildPluginZip(dir)));
  });

  it('puts every file under orchly/', async () => {
    const zip = await JSZip.loadAsync(await buildPluginZip(dir));
    const names = Object.keys(zip.files);
    expect(names).toContain('orchly/orchly.php');
    expect(names).toContain('orchly/readme.txt');
    expect(names.every((n) => n.startsWith('orchly/'))).toBe(true);
  });

  // The plugin refuses an update whose bytes do not hash to the published sha256.
  it('serves the ZIP the version route publishes, built from wordpress-plugin/', async () => {
    const pkg = await pluginPackage();
    expect(sha256Hex(Buffer.from(pkg.zip))).toBe(shippedMeta().sha256);
    expect(pkg.sha256).toBe(sha256Hex(await buildPluginZip(dir)));
    expect(shippedMeta().version).toBe(readPluginMeta(dir).version);
  });
});

describe('AI traffic rules for the plugin', () => {
  const rules = pluginTrackingRules();

  it('covers every crawler the classifier knows', () => {
    for (const token of ['gptbot', 'claudebot', 'perplexitybot', 'googlebot', 'oai-searchbot', 'yandex']) {
      expect(rules.ua_tokens).toContain(token);
    }
  });

  it('splits referrers into host matches and substring matches', () => {
    expect(rules.referrer_hosts).toEqual(expect.arrayContaining(['chatgpt.com', 'perplexity.ai', 'claude.ai', 'gemini.google.com']));
    expect(rules.referrer_contains).toEqual(expect.arrayContaining(['bing.com/chat', 'bing.com/search', 'x.com/i/grok', 'huggingface.co/chat']));
    // `duckduckgo.com/.*ia=chat` reduces to its host; the track route still requires ia=chat.
    expect(rules.referrer_hosts).toContain('duckduckgo.com');
    for (const host of rules.referrer_hosts) expect(host).not.toMatch(/[\\*?]/);
  });

  it('recognises AI utm_source values exactly', () => {
    expect(detectPlatformFromUtm('https://example.com/a?utm_source=chatgpt.com')).toEqual({ platform: 'chatgpt', platformName: 'ChatGPT' });
    expect(detectPlatformFromUtm('https://example.com/a?utm_source=Perplexity')).toEqual({ platform: 'perplexity', platformName: 'Perplexity' });
    expect(detectPlatformFromUtm('https://example.com/a?utm_source=newsletter')).toBeNull();
    expect(detectPlatformFromUtm('https://example.com/a')).toBeNull();
    expect(detectPlatformFromUtm('not a url')).toBeNull();
    expect(rules.utm_sources).toContain('chatgpt.com');
  });
});
