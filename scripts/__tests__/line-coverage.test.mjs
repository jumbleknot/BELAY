// The order-independent line report coverage-gate.mjs reads (feature 025, research R10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { unionRawCoverage } from '../lib/line-coverage.mjs';
import { parseHits } from '../coverage-gate.mjs';

const CLI = fileURLToPath(new URL('../lib/line-coverage.mjs', import.meta.url));
const SRC = 'a();\nif (x) {\n  b();\n}\nc();\n';
function dirs(t) {
  const root = mkdtempSync(join(tmpdir(), 'line-coverage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'm.mjs'), SRC);
  return root;
}
const url = (root, f) => pathToFileURL(join(root, f)).href;
const raw = (u, ...ranges) => ({ result: [{ url: u, functions: [{ ranges: ranges.map(([startOffset, endOffset, count]) => ({ startOffset, endOffset, count })) }] }] });
const body = [SRC.indexOf('{'), SRC.indexOf('}') + 1];

test('a line is covered when any process ran it, whatever order the files are read in', (t) => {
  const root = dirs(t);
  const missed = raw(url(root, 'm.mjs'), [0, SRC.length, 1], [...body, 0]);
  const ran = raw(url(root, 'm.mjs'), [0, SRC.length, 1]);
  const read = (files) => [...unionRawCoverage(files, { root, include: ['*.mjs'] }).get('m.mjs')].map(([l, n]) => `${l}:${n}`).join(' ');
  assert.equal(read([missed]), '1:1 2:1 3:0 4:0 5:1 6:1');
  assert.equal(read([missed, ran]), read([ran, missed]));
  assert.equal(read([ran, missed]), '1:1 2:1 3:1 4:1 5:1 6:1');
});

test('the innermost range decides, and it can be listed first', (t) => {
  const root = dirs(t);
  const m = unionRawCoverage([raw(url(root, 'm.mjs'), [...body, 1], [0, SRC.length, 0])], { root, include: ['*.mjs'] }).get('m.mjs');
  assert.deepEqual([m.get(1), m.get(3), m.get(5)], [0, 1, 0]);
});

test('modules outside include, and outside the repository, are left out; an import query is ignored', (t) => {
  const root = dirs(t);
  const r = unionRawCoverage([raw(`${url(root, 'm.mjs')}?v=1`, [0, SRC.length, 1]), raw(url(root, 'm.test.js'), [0, 1, 1]), raw('file:///elsewhere/m.mjs', [0, 1, 1]), raw('node:fs', [0, 1, 1])], { root, include: ['*.mjs'] });
  assert.deepEqual([...r.keys()], ['m.mjs']);
});

test('CLI: runs the command, reports the lines its child processes ran, and keeps the command\'s exit code', (t) => {
  const root = dirs(t);
  writeFileSync(join(root, 'm.mjs'), 'if (process.argv[2]) {\n  console.log(1);\n} else {\n  console.log(2);\n}\n');
  writeFileSync(join(root, 'run.cjs'), "const { spawnSync } = require('node:child_process');\nspawnSync(process.execPath, ['m.mjs', 'x']);\nprocess.exit(Number(process.argv[2]));\n");
  writeFileSync(join(root, 'policy.yaml'), 'include:\n  - "*.mjs"\n');
  const run = (code) => spawnSync(process.execPath, [CLI, '--policy', 'policy.yaml', '--out', 'out/x.lcov', '--', process.execPath, 'run.cjs', String(code)], { cwd: root, encoding: 'utf8' });
  assert.equal(run(0).status, 0);
  const hits = parseHits(readFileSync(join(root, 'out/x.lcov'), 'utf8')).get('m.mjs');
  assert.deepEqual([hits.get(2), hits.get(4)], [1, 0]);
  assert.equal(run(7).status, 7);
});

test('CLI: a stale report never survives a run that measured nothing, and bad arguments exit 2', (t) => {
  const root = dirs(t);
  writeFileSync(join(root, 'policy.yaml'), 'include:\n  - "*.mjs"\n');
  writeFileSync(join(root, 'x.lcov'), 'stale');
  const r = spawnSync(process.execPath, [CLI, '--policy', 'policy.yaml', '--out', 'x.lcov', '--', process.execPath, '-e', '0'], { cwd: root, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.equal(existsSync(join(root, 'x.lcov')), false);
  assert.equal(spawnSync(process.execPath, [CLI, '--out', 'x'], { cwd: root }).status, 2);
});
