// Writes tinybird/pipes/scoped_*.pipe from the rollup MVs and patches every endpoint to honour the
// `prompt_ids` param (the tag filter). Safe to re-run. See src/lib/tinybird/prompt-scope-pipes.ts.
//   npx tsx scripts/tinybird/apply-prompt-scope.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SCOPED_ROLLUPS, applyPromptScope, renderScopedPipe, scopedPipeName } from '../../src/lib/tinybird/prompt-scope-pipes';

const root = path.join(__dirname, '../../tinybird');

mkdirSync(path.join(root, 'pipes'), { recursive: true });
for (const [rollup, { mv }] of Object.entries(SCOPED_ROLLUPS)) {
  const mvSource = readFileSync(path.join(root, 'materializations', `${mv}.pipe`), 'utf8');
  writeFileSync(path.join(root, 'pipes', `${scopedPipeName(rollup)}.pipe`), renderScopedPipe(rollup, mvSource));
}

let changed = 0;
for (const file of readdirSync(path.join(root, 'endpoints')).filter((f) => f.endsWith('.pipe'))) {
  const p = path.join(root, 'endpoints', file);
  const before = readFileSync(p, 'utf8');
  const after = applyPromptScope(before);
  if (after !== before) {
    writeFileSync(p, after);
    changed++;
    console.log('scoped', file);
  }
}
console.log(`${changed} endpoints updated`);
