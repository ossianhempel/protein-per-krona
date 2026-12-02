import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('the verification feature map covers every user-facing surface', () => {
  const result = spawnSync(process.execPath, ['scripts/control-protein-per-krona.mjs', 'map', '--check'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
