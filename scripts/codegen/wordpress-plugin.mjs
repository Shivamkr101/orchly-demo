/**
 * The WordPress plugin as shipped: its metadata and `orchly.zip`, built from `wordpress-plugin/`.
 * Runs at build time (scripts/codegen/generate-modules.mjs) so no runtime reads project files: a
 * Cloudflare Worker has none, and Vercel and Docker would need them traced into every route.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

/**
 * Every entry gets this timestamp, so the same files always produce the same bytes. The update
 * endpoint publishes the package's SHA-256 and the plugin refuses a download that does not match, so
 * two builds of the same files must never produce different ZIPs. Folders are added explicitly for
 * the same reason: the ones JSZip creates on its own are stamped with the current time.
 */
const ZIP_ENTRY_DATE = new Date('2026-01-01T00:00:00Z');

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The small subset of readme.txt markup WordPress's "View details" modal needs.
 * @param {string} text
 * @returns {string}
 */
export function readmeToHtml(text) {
  const out = [];
  let list = [];
  const flush = () => {
    if (list.length) out.push(`<ul>${list.map((li) => `<li>${li}</li>`).join('')}</ul>`);
    list = [];
  };
  const inline = (s) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const heading = line.match(/^=\s*(.+?)\s*=$/);
    if (heading) { flush(); out.push(`<h4>${inline(heading[1])}</h4>`); continue; }
    const item = line.match(/^[*-]\s+(.+)$/);
    if (item) { list.push(inline(item[1])); continue; }
    flush();
    out.push(`<p>${inline(line)}</p>`);
  }
  flush();
  return out.join('\n');
}

/**
 * Version, requirements and readme sections, from the plugin header and readme.txt.
 * @param {string} dir the plugin folder
 */
export function readPluginMeta(dir) {
  const mainFile = path.join(dir, 'orchly.php');
  const main = fs.readFileSync(mainFile, 'utf8');
  const readme = fs.readFileSync(path.join(dir, 'readme.txt'), 'utf8');

  const header = (name) => main.match(new RegExp(`^\\s*\\*\\s*${name}:\\s*(.+)$`, 'mi'))?.[1].trim() ?? '';
  const readmeHeader = (name) => readme.match(new RegExp(`^${name}:\\s*(.+)$`, 'mi'))?.[1].trim() ?? '';
  const section = (name) => readme.match(new RegExp(`== ${name} ==\\n([\\s\\S]*?)(?=\\n== |$)`))?.[1].trim() ?? '';

  return {
    version: header('Version'),
    requires: header('Requires at least'),
    requiresPhp: header('Requires PHP'),
    tested: readmeHeader('Tested up to'),
    lastUpdated: fs.statSync(mainFile).mtime.toISOString().slice(0, 10),
    descriptionHtml: readmeToHtml(section('Description')),
    changelogHtml: readmeToHtml(section('Changelog')),
  };
}

/**
 * `orchly.zip` with everything under `orchly/`, the folder name WordPress installs and updates.
 * @param {string} dir the plugin folder
 * @returns {Promise<Buffer>}
 */
export async function buildPluginZip(dir) {
  const zip = new JSZip();
  const entry = { date: ZIP_ENTRY_DATE, createFolders: false };
  zip.file('orchly/', null, { ...entry, dir: true });
  const walk = (current, rel) => {
    const entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const item of entries) {
      if (item.name.startsWith('.') || item.name === 'node_modules') continue;
      const full = path.join(current, item.name);
      const inZip = rel ? `${rel}/${item.name}` : item.name;
      if (item.isDirectory()) {
        zip.file(`orchly/${inZip}/`, null, { ...entry, dir: true });
        walk(full, inZip);
      } else if (item.isFile()) zip.file(`orchly/${inZip}`, fs.readFileSync(full), entry);
    }
  };
  walk(dir, '');
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 }, platform: 'UNIX' });
}

/** @param {Buffer} bytes */
export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}
