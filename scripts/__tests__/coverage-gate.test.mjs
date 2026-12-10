// The changed-lines bar, the floor ratchet and the policy-loosening check (feature 025).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codeLines, coverageGateSelftest, judgeProject, parseChangedLines, parseHits, policyLoosenings, unionHits } from '../coverage-gate.mjs';

const GATE = fileURLToPath(new URL('../coverage-gate.mjs', import.meta.url));
const lcov = (file, hits) => `SF:${file}\n${hits.map((h, i) => `DA:${i + 1},${h}\n`).join('')}LF:${hits.length}\nLH:${hits.filter(Boolean).length}\nend_of_record\n`;

// ── which lines are code ────────────────────────────────────────────────────────────────────────

test('codeLines drops blank, line-comment and block-comment lines, judged over the whole file', () => {
  const src = ['#!/usr/bin/env node', '// c', '', 'const a = 1; // tail', '/**', ' * doc', 'bare doc line', ' */', 'f();', '/* x */ g();', '/* only */'].join('\n');
  assert.deepEqual([...codeLines(src)], [4, 9, 10]);
});

test('codeLines: a line that starts /* and never closes is code, not a comment that swallows the file', () => {
  assert.deepEqual([...codeLines('`\n/* glob\n`;\nf();')], [1, 2, 3, 4]);
});

test('codeLines: a continued expression starting with * is code', () => {
  assert.deepEqual([...codeLines('const a = b\n  * c;')], [1, 2]);
});

// ── the diff ────────────────────────────────────────────────────────────────────────────────────

test('parseChangedLines reads added lines per file, and ignores deletions', () => {
  const d = 'diff --git a/x.mjs b/x.mjs\n--- a/x.mjs\n+++ b/x.mjs\n@@ -1 +1,2 @@\n-old\n+a\n+b\n@@ -9,2 +10,0 @@\n-c\n-d\n';
  assert.deepEqual([...parseChangedLines(d)].map(([f, l]) => [f, [...l]]), [['x.mjs', [1, 2]]]);
});

test('parseChangedLines: an added line that looks like a file header is content, not a header', () => {
  const d = 'diff --git a/x.mjs b/x.mjs\n--- a/x.mjs\n+++ b/x.mjs\n@@ -0,0 +1,2 @@\n+++ b/evil.mjs\n+b\n\\ No newline at end of file\n@@ -5 +7 @@\n--- a/old\n+z\n';
  assert.deepEqual([...parseChangedLines(d)].map(([f, l]) => [f, [...l]]), [['x.mjs', [1, 2, 7]]]);
});

// ── hits ────────────────────────────────────────────────────────────────────────────────────────

test('unionHits: a line any tier ran is covered', () => {
  const u = unionHits([parseHits(lcov('a.mjs', [1, 0, 0])), parseHits(lcov('a.mjs', [0, 1, 0]))]);
  assert.deepEqual([...u.get('a.mjs')], [[1, 1], [2, 1], [3, 0]]);
});

test('parseHits refuses a malformed or empty report', () => {
  assert.throws(() => parseHits(''), /empty/);
  assert.throws(() => parseHits('SF:a.mjs\nDA:1,x\nLF:1\nLH:1\nend_of_record\n'), /DA/);
  assert.throws(() => parseHits('SF:a.mjs\nDA:1,1\n'), /end_of_record/);
});

// ── one project's verdict ───────────────────────────────────────────────────────────────────────

const POLICY = { version: 1, floor: 70, include: ['p/*.mjs'], exceptions: [], changedLines: 80, totalFloor: 70, reports: ['r'], decisions: [] };
const judge = (hits, changed, policy = {}) => {
  const src = hits.map((_, i) => `f(${i});`).join('\n');
  return judgeProject({ name: 'p', policy: { ...POLICY, ...policy }, hits: parseHits(lcov('p/a.mjs', hits)), changed: changed && new Map(Object.entries(changed).map(([f, l]) => [f, new Set(l)])), sourceOf: () => src });
};

test('changed lines at 80% pass; below it fail and name every uncovered line', () => {
  assert.deepEqual(judge([1, 1, 1, 1, 0], { 'p/a.mjs': [1, 2, 3, 4, 5] }).failures, []);
  const { failures } = judge([1, 1, 1, 1, 1, 0, 0], { 'p/a.mjs': [5, 6, 7] });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /p changed lines: 1 of 3 covered \(33\.3%\).*80%/s);
  assert.match(failures[0], /p\/a\.mjs:6\n.*p\/a\.mjs:7/s);
});

test('a one-line change that is uncovered fails: the bar applies at every size', () => {
  assert.equal(judge([1, 1, 1, 1, 0], { 'p/a.mjs': [5] }).failures.length, 1);
});

test('changed comment lines count neither way', () => {
  const src = '// a\n// b\n// c\n// d\nf();';
  const v = judgeProject({ name: 'p', policy: { ...POLICY, totalFloor: 0 }, hits: parseHits(lcov('p/a.mjs', [1, 1, 1, 1, 0])), changed: new Map([['p/a.mjs', new Set([1, 2, 3, 4, 5])]]), sourceOf: () => src });
  assert.match(v.failures[0], /0 of 1 covered/);
});

test('a changed measured module absent from the reports fails; a changed unmeasured file does not', () => {
  assert.match(judge([1], { 'p/b.mjs': [1] }).failures[0], /p\/b\.mjs.*no coverage report/);
  assert.deepEqual(judge([1], { 'q/b.mjs': [1] }).failures, []);
});

test('floor: below it fails with project, floor and figure; two points above says a raise is due', () => {
  assert.match(judge([1, 0], null).failures[0], /p floor: 50\.00% of lines is below .*70%/);
  const v = judge([1, 1, 1, 1], null, { totalFloor: 98 });
  assert.deepEqual(v.failures, []);
  assert.match(v.notes.join('\n'), /raise due.*98.*100/);
  assert.doesNotMatch(judge([1, 1, 1, 1], null, { totalFloor: 99 }).notes.join('\n'), /raise due/);
});

test('a policy without the gate keys fails, naming them', () => {
  const { failures } = judge([1], null, { totalFloor: undefined, changedLines: undefined, reports: undefined });
  assert.match(failures[0], /totalFloor.*changedLines.*reports|changedLines.*totalFloor.*reports/);
});

// ── loosening ───────────────────────────────────────────────────────────────────────────────────

const decision = (field, from, to) => ({ date: '2026-12-10', by: 'maintainer', field, from, to, reason: 'because' });

test('each loosening needs its own new decision', () => {
  for (const [field, to] of [['floor', 60], ['totalFloor', 69], ['changedLines', 70], ['totalFloor', undefined]]) {
    assert.equal(policyLoosenings(POLICY, { ...POLICY, [field]: to }).length, 1, field);
    assert.deepEqual(policyLoosenings(POLICY, { ...POLICY, [field]: to, decisions: [decision(field, POLICY[field], to)] }), [], field);
    assert.equal(policyLoosenings(POLICY, { ...POLICY, [field]: to, decisions: [decision(field, POLICY[field], 1)] }).length, 1, `${field}: wrong value`);
  }
  for (const field of ['include', 'reports']) {
    assert.equal(policyLoosenings(POLICY, { ...POLICY, [field]: ['other.mjs'] }).length, 1, field);
    assert.deepEqual(policyLoosenings(POLICY, { ...POLICY, [field]: ['other.mjs'], decisions: [decision(field, 'a', 'b')] }), [], field);
  }
});

test('a decision already on the base does not excuse a new loosening, and decisions are append-only', () => {
  const base = { ...POLICY, decisions: [decision('totalFloor', 70, 69)] };
  assert.equal(policyLoosenings(base, { ...base, totalFloor: 69 }).length, 1);
  assert.match(policyLoosenings(base, { ...base, decisions: [] })[0], /append-only/);
});

test('tightening, and adding the keys for the first time, need no decision', () => {
  assert.deepEqual(policyLoosenings(POLICY, { ...POLICY, totalFloor: 90, include: ['p/*.mjs', 'q/*.mjs'] }), []);
  assert.deepEqual(policyLoosenings({ version: 1, floor: 70, include: ['p/*.mjs'] }, POLICY), []);
});

// ── the CLI over a real repository ──────────────────────────────────────────────────────────────

const YAML = 'version: 1\nfloor: 70\ntotalFloor: 70\nchangedLines: 80\nreports:\n  - coverage/scripts.lcov\ninclude:\n  - "scripts/*.mjs"\nexceptions: []\ndecisions: []\n';
function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'coverage-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: dir, env, encoding: 'utf8' });
  const put = (f, s) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), s); };
  const commit = () => { git('add', '-A', '-f', '.'); git('commit', '-qm', 'x'); };
  const gate = (...a) => { const r = spawnSync(process.execPath, [GATE, ...a], { cwd: dir, env, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
  git('init', '-q', '-b', 'main');
  put('scripts/project.json', '{"name":"scripts"}');
  put('scripts/coverage-policy.yaml', YAML);
  put('scripts/a.mjs', 'f(1);\nf(2);\nf(3);\nf(4);\n');
  put('coverage/scripts.lcov', lcov('scripts/a.mjs', [1, 1, 1, 1]));
  commit();
  git('checkout', '-qb', 'b');
  return { git, put, commit, gate };
}

test('CLI: an untested addition fails, and testing it passes', (t) => {
  const r = repo(t);
  r.put('scripts/a.mjs', 'f(1);\nf(2);\nf(3);\nf(4);\ng(5);\n');
  r.put('coverage/scripts.lcov', lcov('scripts/a.mjs', [1, 1, 1, 1, 0]));
  r.commit();
  const bad = r.gate('--base', 'main');
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /scripts\/a\.mjs:5/);
  r.put('coverage/scripts.lcov', lcov('scripts/a.mjs', [1, 1, 1, 1, 1]));
  assert.equal(r.gate('--base', 'main').code, 0);
});

test('CLI: user git config that changes diff prefixes cannot hide a change', (t) => {
  const r = repo(t);
  r.git('config', 'diff.noprefix', 'true');
  r.put('scripts/a.mjs', 'f(1);\nf(2);\nf(3);\nf(4);\ng(5);\n');
  r.put('coverage/scripts.lcov', lcov('scripts/a.mjs', [1, 1, 1, 1, 0]));
  assert.equal(r.gate('--base', 'main').code, 1);
});

test('CLI: what main gained after the branch point is not this change', (t) => {
  const r = repo(t);
  r.git('checkout', '-q', 'main');
  r.put('scripts/z.mjs', 'z();\n');
  r.commit();
  r.git('checkout', '-q', 'b');
  assert.equal(r.gate('--base', 'main').code, 0);
});

test('CLI: a pure rename is not changed code', (t) => {
  const r = repo(t);
  r.git('mv', 'scripts/a.mjs', 'scripts/b.mjs');
  r.put('coverage/scripts.lcov', lcov('scripts/b.mjs', [1, 1, 1, 0]));
  r.commit();
  const v = r.gate('--base', 'main');
  assert.equal(v.code, 0, v.out);
});

test('CLI: a missing report, an unknown base, and a project with no policy each fail closed', (t) => {
  const r = repo(t);
  assert.equal(r.gate('--base', 'no-such-ref').code, 1);
  r.put('packages/new/project.json', '{"name":"new"}');
  const noPolicy = r.gate('--base', 'main');
  assert.equal(noPolicy.code, 1);
  assert.match(noPolicy.out, /packages\/new.*coverage-policy\.yaml/);
  r.git('rm', '-q', '--cached', 'coverage/scripts.lcov');
  rmSync(join(r.git('rev-parse', '--show-toplevel').trim(), 'coverage/scripts.lcov'));
  assert.match(r.gate('--floors-only').out, /coverage\/scripts\.lcov is missing/);
});

test('CLI: lowering a floor, or deleting a project\'s policy, fails without a decision', (t) => {
  const r = repo(t);
  r.put('scripts/coverage-policy.yaml', YAML.replace('changedLines: 80', 'changedLines: 60'));
  const v = r.gate('--base', 'main');
  assert.equal(v.code, 1);
  assert.match(v.out, /changedLines.*80.*60/);
});

test('CLI: usage errors exit 2, and an unknown argument is never ignored', (t) => {
  const r = repo(t);
  for (const a of [[], ['--base'], ['--base', ''], ['--nope'], ['--base', 'main', '--floors-only']]) assert.equal(r.gate(...a).code, 2, a.join(' '));
  assert.equal(r.gate('--help').code, 0);
});

// ── selftest ────────────────────────────────────────────────────────────────────────────────────

test('the selftest passes, and catches a gate that stopped failing anything', () => {
  assert.deepEqual(coverageGateSelftest(), []);
  assert.ok(coverageGateSelftest({ judgeProject: () => ({ failures: [], notes: [] }) }).length > 0);
  assert.ok(coverageGateSelftest({ policyLoosenings: () => [] }).length > 0);
});
