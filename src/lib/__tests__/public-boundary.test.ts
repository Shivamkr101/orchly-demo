import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { publicPathFilter } from '../../../scripts/lib/public-paths.mjs';

/**
 * The public repository is this tree without paid code. Public files may name the plug-in
 * contract at the top of ee/ (ee/server.ts, ee/client.ts, ...), ee/docs/ and globs in tool settings, but never a
 * file inside a paid feature: in the public repository it would point at nothing, and it describes
 * code that is not published.
 */
const ROOT = path.resolve(import.meta.dirname, '../../..');
const NESTED = /\bee\/[\w.-]+\/[\w./[\]-]*[*{]?/g;
/** Where paid docs live, which the docs check names. */
const CONTRACT = new Set(['ee/docs/']);
const TEXT = /\.(ts|tsx|mts|mjs|js|json|jsonc|md|sql|yml|yaml|toml|sh|txt)$|(^|\/)(Dockerfile|\.dockerignore|\.gitignore)$/;

describe('public files', () => {
  it('name no file inside a paid feature', () => {
    const isPublic = publicPathFilter(ROOT);
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter((f) => f && isPublic(f) && TEXT.test(f) && f !== 'package-lock.json' && fs.existsSync(path.join(ROOT, f)));
    const found = files.flatMap((f) =>
      [...fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(NESTED)].map((m) => m[0]).filter((p) => !/[*{]$/.test(p) && !CONTRACT.has(p)).map((p) => `${f}: ${p}`),
    );
    expect(found).toEqual([]);
  });
});
