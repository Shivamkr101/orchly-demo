/**
 * A stand-in for Orchly that the plugin under test talks to. Verifies signatures the way the real
 * routes do, records every request so tests can assert on exactly what the plugin sent, and can be told
 * to fail (Orchly down, a tampered package) to exercise the plugin's error paths.
 *
 * Control endpoints (tests only): POST /__reset {config}, POST /__config {config}, GET /__requests.
 */
import { createHash } from 'node:crypto';
import http from 'node:http';
import zlib from 'node:zlib';
import { pluginTrackingRules } from '../../src/lib/ai-traffic/patterns';
import { HEADER_KEY_ID, keyId, verifySignature } from '../../src/lib/wordpress/signature';

interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
  at: number;
  /** `valid`, `unsigned`, or why the signature was refused. */
  signature: string;
}

interface MockConfig {
  /** The key the plugin must sign with. */
  key: string;
  /** Version the update endpoint advertises. */
  version: string;
  handshakeStatus: number;
  /** Status the track endpoint answers with, to simulate Orchly being down. */
  trackStatus: number;
  /** Status the stats endpoint answers with. */
  statsStatus: number;
  /** Override the published package checksum, to simulate a tampered download. */
  packageSha256: string | null;
}

/** The "package" the download endpoint serves. */
const PACKAGE_BYTES = Buffer.from('PK mock orchly package for checksum tests');

const DEFAULTS: MockConfig = { key: '', version: '4.0.0', handshakeStatus: 200, trackStatus: 200, statsStatus: 200, packageSha256: null };

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(typed) >>> 0);
  return Buffer.concat([length, typed, crc]);
}

/** A real PNG, so WordPress's image handling accepts it. Colour varies so every file differs. */
function makePng(seed: string, size = 24): Buffer {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const rgb = [h & 255, (h >> 8) & 255, (h >> 16) & 255];
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const row = size * 3 + 1;
  const raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = y * row + 1 + x * 3;
      raw[o] = rgb[0];
      raw[o + 1] = rgb[1];
      raw[o + 2] = rgb[2];
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function startMockOrchly(port: number): Promise<{ close: () => Promise<void> }> {
  let requests: RecordedRequest[] = [];
  let config: MockConfig = { ...DEFAULTS };
  const nonces = new Set<string>();

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', `http://localhost:${port}`);
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: unknown = raw;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v ?? '')]));
      const json = (status: number, payload: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };

      if (url.pathname === '/__requests') return json(200, requests);
      if (url.pathname === '/__reset') {
        requests = [];
        config = { ...DEFAULTS, ...((body as { config?: Partial<MockConfig> })?.config ?? {}) };
        return json(200, { ok: true });
      }
      if (url.pathname === '/__config') {
        config = { ...config, ...((body as { config?: Partial<MockConfig> })?.config ?? {}) };
        return json(200, config);
      }

      // What the real routes do: find the key by id, check the signature, refuse a nonce seen before.
      const signature = (() => {
        if (!headers['x-orchly-signature']) return 'unsigned';
        if (!config.key) return 'no-key-configured';
        if (headers[HEADER_KEY_ID.toLowerCase()] !== keyId(config.key)) return 'unknown_key';
        const result = verifySignature(
          config.key,
          { get: (name: string) => headers[name.toLowerCase()] ?? null },
          { method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, body: raw },
        );
        if (!result.ok) return result.reason;
        if (nonces.has(result.nonce)) return 'replayed';
        nonces.add(result.nonce);
        return 'valid';
      })();

      requests.push({ method: req.method ?? 'GET', path: url.pathname, query: Object.fromEntries(url.searchParams), headers, body, at: Date.now(), signature });

      if (url.pathname === '/api/plugins/wordpress/handshake') {
        if (config.handshakeStatus !== 200) return json(config.handshakeStatus, { error: 'Mock refused the handshake.' });
        if (signature !== 'valid') return json(401, { error: `Orchly did not recognise this key (${signature}).` });
        return json(200, {
          workspace: { id: '00000000-0000-4000-8000-00000000e2e0', name: 'E2E Workspace' },
          reachable: true,
          reach_error: null,
          app_url: `http://localhost:${port}/e2e`,
          tracking: pluginTrackingRules(),
        });
      }
      if (url.pathname === '/api/plugins/wordpress/stats') {
        if (signature !== 'valid') return json(401, { error: `Invalid signature (${signature}).` });
        if (config.statsStatus !== 200) return json(config.statsStatus, { error: 'Mock Orchly is down.' });
        return json(200, {
          ai_traffic: {
            days: 30,
            crawler_visits: { total: 1234, change_pct: 12.5 },
            referral_visits: { total: 56, change_pct: -4 },
            top_platforms: [{ platform: 'chatgpt', name: 'ChatGPT', crawler: 800, referral: 40 }],
            platforms: [
              { platform: 'chatgpt', name: 'ChatGPT', logo: null, bot: 800, human: 40, bot_change_pct: 10, human_change_pct: 100 },
              { platform: 'claude', name: 'Claude', logo: null, bot: 300, human: 10, bot_change_pct: -5, human_change_pct: 0 },
            ],
            others: { platforms: 3, bot: 134, human: 6 },
            timeseries: Array.from({ length: 30 }, (_, i) => ({
              date: new Date(Date.now() - (29 - i) * 86_400_000).toISOString().slice(0, 10),
              bot: (i * 7) % 50,
              human: i % 4,
            })),
          },
          publishing: { published: 3, updated: 2 },
          site_health: { open_issues: 7 },
          links: { ai_traffic: `http://localhost:${port}/e2e/ai-traffic`, site_health: `http://localhost:${port}/e2e/site-health` },
        });
      }
      if (url.pathname === '/api/ai-traffic/track') {
        if (signature !== 'valid') return json(401, { error: `Invalid signature (${signature}).` });
        if (config.trackStatus !== 200) return json(config.trackStatus, { error: 'Mock Orchly is down.' });
        return json(200, { success: true, stored: true });
      }
      if (url.pathname === '/api/plugins/wordpress/version') {
        return json(200, {
          version: config.version,
          download_url: `http://host.docker.internal:${port}/download/orchly.zip`,
          sha256: config.packageSha256 ?? createHash('sha256').update(PACKAGE_BYTES).digest('hex'),
          requires: '5.9',
          requires_php: '7.4',
          tested: '6.9',
          last_updated: '2026-09-14',
          sections: { description: '<p>Orchly</p>', changelog: '<p>Mock</p>' },
        });
      }
      if (url.pathname === '/download/orchly.zip') {
        res.writeHead(200, { 'Content-Type': 'application/zip' });
        return res.end(PACKAGE_BYTES);
      }
      if (url.pathname.startsWith('/img/')) {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(makePng(url.pathname));
      }
      return json(404, { error: 'Not found in mock' });
    });
  });

  await new Promise<void>((resolve) => server.listen(port, '0.0.0.0', resolve));
  return { close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
