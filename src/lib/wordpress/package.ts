/**
 * The plugin as shipped: its version, its readme, and the ZIP people install. Both are built from
 * `wordpress-plugin/` at build time (scripts/codegen/generate-modules.mjs), so the version advertised
 * and the bytes served come from the same files on every runtime. Nothing is templated into the ZIP:
 * the connection key is pasted in WordPress, never baked into a download.
 */
import { PLUGIN_META } from './plugin-meta.generated';
import type { PluginMeta } from './types';

export function readPluginMeta(): PluginMeta {
  return PLUGIN_META;
}

/** Positive when `a` is newer than `b`. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

let zip: Uint8Array | null = null;

/** The ZIP and its SHA-256. Imported on first use, so routes that only read the version skip it. */
export async function pluginPackage(): Promise<{ version: string; zip: Uint8Array; sha256: string }> {
  zip ??= Buffer.from((await import('./plugin-zip.generated')).PLUGIN_ZIP_BASE64, 'base64');
  return { version: PLUGIN_META.version, zip, sha256: PLUGIN_META.sha256 };
}
