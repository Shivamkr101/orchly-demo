/**
 * Which files belong to the public repository. Paid features (ee/ and every *.ee.* entry file) never
 * do; Orchly Cloud's own operations are listed in scripts/release/private-paths.txt, which exists only
 * in the private repository. The export (scripts/release/export.mjs) and the docs check share this.
 */
import fs from 'node:fs';
import path from 'node:path';

const LIST = 'scripts/release/private-paths.txt';

/** The repository-relative paths in the private list, without comments or blank lines. */
export function privatePathList(root) {
  const file = path.join(root, LIST);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.replace(/#.*/, '').trim())
    .filter(Boolean)
    .map((p) => p.replace(/\/$/, ''));
}

/** A predicate over repository-relative paths (forward slashes): true when the file is public. */
export function publicPathFilter(root) {
  const listed = privatePathList(root);
  return (rel) => {
    const p = rel.split(path.sep).join('/');
    if (p === 'ee' || p.startsWith('ee/')) return false;
    if (/(^|\/)[^/]*\.ee\.[^/]+$/.test(p)) return false;
    return !listed.some((l) => p === l || p.startsWith(`${l}/`));
  };
}
