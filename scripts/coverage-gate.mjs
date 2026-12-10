#!/usr/bin/env node
// coverage-gate.mjs: changed code must be tested, and coverage cannot silently decline (feature 025).
//
// Runs after the test targets, over the lcov reports they wrote; it runs no test itself. Every Nx project keeps a
// coverage-policy.yaml in its root, and for each one this fails when:
//   - fewer than `changedLines`% of the executable lines the change adds or modifies were run (--base only);
//   - the project's whole figure, all its reports together, is below `totalFloor`;
//   - the change loosens that policy without a new `decisions` entry (--base only);
//   - anything needed to judge is missing. Absence is never a pass.
// check-coverage.mjs keeps the separate 70% per-module floor. Adapted from MCM's feature 114.
//
// NODE'S LCOV LISTS EVERY SOURCE LINE, comments and blank lines included, and counts them as covered (measured on
// Node 26). Left in, a well-commented untested function would clear the bar, so codeLines() drops them everywhere.
import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, matchesGlob, posix, resolve } from 'node:path';
import { parse } from 'yaml';
import { listSourceModules, parseLcov, validatePolicy } from './check-coverage.mjs';
import { isMain } from './lib/is-main.mjs';

const RAISE_DUE_MARGIN = 2;
const GATE_KEYS = ['changedLines', 'totalFloor', 'reports'];
const PROJECT_GLOBS = ['scripts', ...['agents', 'backend', 'frontend', 'infrastructure-as-code', 'mcp-servers', 'packages', 'tools'].map((d) => `${d}/*`)];
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|py|rs)$/;
const TEST_FILE = /(?:^|\/)(?:__tests__|tests?)\/|\.test\.[^/]+$/;

const pct = (n) => `${n.toFixed(2)}%`;

class GateError extends Error {}
class UsageError extends Error {}

// ── reading ─────────────────────────────────────────────────────────────────────────────────────

/** The 1-based numbers of the lines holding code, judged over the WHOLE file: a diff hunk can start mid-comment. */
export function codeLines(source) {
  const lines = source.split(/\r?\n/);
  const code = new Set();
  let inBlock = false;
  for (const [i, line] of lines.entries()) {
    let t = line.trim();
    if (inBlock) {
      const close = t.indexOf('*/');
      if (close === -1) continue;
      inBlock = false;
      t = t.slice(close + 2).trim();
    }
    while (t.startsWith('/*')) {
      const close = t.indexOf('*/', 2);
      if (close !== -1) { t = t.slice(close + 2).trim(); continue; }
      // Never closed means it is not a comment (a template string, say). Swallowing the rest would hide real code.
      inBlock = lines.slice(i + 1).some((l) => l.includes('*/'));
      break;
    }
    if (inBlock || t === '' || t.startsWith('//') || (i === 0 && t.startsWith('#!'))) continue;
    code.add(i + 1);
  }
  return code;
}

/** Map<file, Set<line>> of added or modified lines, from `git diff --unified=0`. Hunk BODIES are skipped by count, so
 *  an added line that looks like a `+++ ` header is never read as one. */
export function parseChangedLines(diff) {
  const out = new Map();
  let file = null;
  let body = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('\\')) continue;   // "\ No newline at end of file"
    if (body > 0) { body -= 1; continue; }
    if (line.startsWith('+++ ')) {
      file = line === '+++ /dev/null' ? null : line.slice('+++ b/'.length);
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    const added = Number(hunk[3] ?? 1);
    body = Number(hunk[1] ?? 1) + added;
    if (!file || added === 0) continue;
    if (!out.has(file)) out.set(file, new Set());
    for (let n = 0; n < added; n += 1) out.get(file).add(Number(hunk[2]) + n);
  }
  return out;
}

/** Map<file, Map<line, hits>> from lcov text. Malformed or empty throws: it must never read as "nothing to judge". */
export function parseHits(text) {
  if (parseLcov(text).size === 0) throw new GateError('the report is empty');
  const out = new Map();
  let lines = null;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith('SF:')) {
      const file = raw.slice(3).replace(/\\/g, '/');
      if (!out.has(file)) out.set(file, new Map());
      lines = out.get(file);
    } else if (raw.startsWith('DA:')) {
      const m = /^DA:(\d+),(\d+)/.exec(raw);
      if (!m) throw new GateError(`malformed record "${raw}"`);
      lines.set(Number(m[1]), (lines.get(Number(m[1])) ?? 0) + Number(m[2]));
    }
  }
  return out;
}

/** A line any report ran is covered. */
export function unionHits(reports) {
  const out = new Map();
  for (const report of reports) {
    for (const [file, lines] of report) {
      if (!out.has(file)) out.set(file, new Map());
      const into = out.get(file);
      for (const [line, hits] of lines) into.set(line, (into.get(line) ?? 0) + hits);
    }
  }
  return out;
}

// ── judging ─────────────────────────────────────────────────────────────────────────────────────

const inPolicy = (policy, file) => policy.include.some((p) => matchesGlob(file, p));

/**
 * One project's verdict.
 * @param {{name: string, policy: object, hits: Map, changed: Map|null, sourceOf: (file: string) => string}} input
 *   `changed` is null when there is no base to compare with (a push to main): only the floor is judged.
 * @returns {{failures: string[], notes: string[]}}
 */
export function judgeProject({ name, policy, hits, changed, sourceOf }) {
  const missing = GATE_KEYS.filter((k) => policy[k] === undefined);
  if (missing.length) return { failures: [`${name}: its coverage-policy.yaml has no ${missing.join(', ')}`], notes: [] };
  const failures = [];
  const notes = [];

  const code = new Map();
  let found = 0;
  let hit = 0;
  for (const [file, lines] of hits) {
    if (!inPolicy(policy, file)) continue;
    code.set(file, codeLines(sourceOf(file)));
    for (const [line, n] of lines) {
      if (!code.get(file).has(line)) continue;
      found += 1;
      if (n > 0) hit += 1;
    }
  }
  if (found === 0) return { failures: [`${name}: its reports hold no measured module, so nothing was measured`], notes };

  const figure = (100 * hit) / found;
  if (figure < policy.totalFloor) {
    failures.push(`${name} floor: ${pct(figure)} of lines is below the recorded floor of ${policy.totalFloor}%. Restore the tests; lowering totalFloor needs a decisions entry in its coverage-policy.yaml`);
  } else {
    notes.push(`${name}: ${pct(figure)} of executable lines, floor ${policy.totalFloor}%`);
    if (figure >= policy.totalFloor + RAISE_DUE_MARGIN) notes.push(`${name}: raise due at close-out, totalFloor ${policy.totalFloor} -> ${Math.floor(figure)}`);
  }

  let covered = 0;
  const uncovered = [];
  for (const [file, lines] of changed ?? []) {
    if (!inPolicy(policy, file)) continue;
    const measured = hits.get(file);
    if (!measured) {
      failures.push(`${name}: changed module ${file} is in no coverage report. No test loads it, or the measurement is broken`);
      continue;
    }
    for (const line of [...lines].sort((a, b) => a - b)) {
      if (!measured.has(line) || !code.get(file).has(line)) continue;
      if (measured.get(line) > 0) covered += 1;
      else uncovered.push(`${file}:${line}`);
    }
  }
  const total = covered + uncovered.length;
  if (total > 0) {
    const share = `${name} changed lines: ${covered} of ${total} covered (${((100 * covered) / total).toFixed(1)}%)`;
    if ((100 * covered) / total < policy.changedLines) {
      failures.push(`${share}, the bar is ${policy.changedLines}%. Add a test that runs these lines:\n${uncovered.map((u) => `    ${u}`).join('\n')}`);
    } else notes.push(share);
  }
  return { failures, notes };
}

/** Ways `head` is looser than `base` without a decision recorded in this change, one line each. */
export function policyLoosenings(base, head) {
  const before = base.decisions ?? [];
  const after = head.decisions ?? [];
  if (JSON.stringify(after.slice(0, before.length)) !== JSON.stringify(before)) return ['decisions is append-only: an entry on the base was changed or removed'];
  const fresh = after.slice(before.length);
  const problems = [];
  for (const field of ['floor', 'totalFloor', 'changedLines']) {
    if (base[field] === undefined || head[field] >= base[field]) continue;
    if (!fresh.some((d) => d.field === field && d.from === base[field] && d.to === head[field])) problems.push(`${field} lowered ${base[field]} -> ${head[field]} with no decisions entry`);
  }
  for (const field of ['include', 'reports']) {
    const dropped = (base[field] ?? []).filter((x) => !(head[field] ?? []).includes(x));
    if (dropped.length && !fresh.some((d) => d.field === field)) problems.push(`${field} no longer lists ${dropped.join(', ')}, with no decisions entry`);
  }
  return problems;
}

// ── the repository ──────────────────────────────────────────────────────────────────────────────

function gate({ root, base }) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
  const failures = [];
  const notes = [];
  let mergeBase = null;
  let changed = null;
  if (base) {
    try {
      mergeBase = git('merge-base', base, 'HEAD').trim();
      // Against the working tree, which is what the reports measured. Prefixes are forced: user config can change them.
      changed = parseChangedLines(git('-c', 'core.quotePath=false', 'diff', '--unified=0', '--find-renames', '--diff-filter=AMR', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', mergeBase));
    } catch (e) {
      throw new GateError(`cannot compare with ${base}: ${String(e.stderr || e.message).trim()}`);
    }
  }

  const projects = PROJECT_GLOBS.flatMap((g) => globSync(`${g}/project.json`, { cwd: root })).map((f) => dirname(f).replace(/\\/g, '/')).sort();
  const policies = [];
  for (const project of projects) {
    const policyPath = `${project}/coverage-policy.yaml`;
    if (!existsSync(resolve(root, policyPath))) {
      failures.push(`${project} has no coverage-policy.yaml: every Nx project is measured, or nothing notices that it is not`);
      continue;
    }
    try {
      const raw = parse(readFileSync(resolve(root, policyPath), 'utf8'));
      const policy = validatePolicy(raw, { modules: listSourceModules(Array.isArray(raw?.include) ? raw.include.filter((p) => typeof p === 'string') : [], root) });
      policies.push(policy);
      if (mergeBase && git('ls-tree', '--name-only', mergeBase, '--', policyPath).trim()) {
        for (const p of policyLoosenings(parse(git('show', `${mergeBase}:${policyPath}`)), policy)) failures.push(`${policyPath}: ${p}`);
      }
      const hits = unionHits((policy.reports ?? []).map((report) => {
        if (!existsSync(resolve(root, report))) throw new GateError(`coverage report ${report} is missing: run the project's test targets first`);
        try { return parseHits(readFileSync(resolve(root, report), 'utf8')); } catch (e) { throw new GateError(`${report}: ${e.message}`); }
      }));
      const v = judgeProject({ name: project, policy, hits, changed, sourceOf: (f) => readFileSync(resolve(root, f), 'utf8') });
      failures.push(...v.failures);
      notes.push(...v.notes);
    } catch (e) {
      failures.push(`${project}: ${e.message}`);
    }
  }
  if (projects.length === 0) failures.push('no Nx project found: run this from the repository root');

  const unmeasured = [...(changed?.keys() ?? [])].filter((f) => SOURCE_FILE.test(f) && !TEST_FILE.test(f) && !policies.some((p) => inPolicy(p, f)));
  if (unmeasured.length) notes.push(`changed source no project measures, so not judged: ${unmeasured.join(', ')}`);
  if (base) {
    const untracked = git('ls-files', '--others', '--exclude-standard').split('\n').filter((f) => policies.some((p) => inPolicy(p, f)));
    if (untracked.length) notes.push(`untracked, so not judged until git add: ${untracked.map((f) => posix.normalize(f)).join(', ')}`);
  }
  return { failures, notes };
}

// ── --selftest ──────────────────────────────────────────────────────────────────────────────────

/** Judges synthetic input, so a gate that has stopped failing anything is caught before CI trusts it. */
export function coverageGateSelftest(deps = {}) {
  const d = { judgeProject, policyLoosenings, ...deps };
  const policy = { version: 1, floor: 70, include: ['p/*.mjs'], exceptions: [], changedLines: 80, totalFloor: 50, reports: ['r'], decisions: [] };
  const hits = new Map([['p/a.mjs', new Map([[1, 1], [2, 1], [3, 0]])]]);
  const failsWhen = (changed, over = {}) => d.judgeProject({ name: 'p', policy: { ...policy, ...over }, hits, changed, sourceOf: () => 'f();\n// c\ng();' }).failures.length > 0;
  const at = (file, ...lines) => new Map([[file, new Set(lines)]]);
  const cases = [
    ['a covered change', failsWhen(at('p/a.mjs', 1)) === false],
    ['an uncovered change', failsWhen(at('p/a.mjs', 3))],
    ['a comment beside an uncovered change', failsWhen(at('p/a.mjs', 2, 3))],
    ['a changed module in no report', failsWhen(at('p/b.mjs', 1))],
    ['a breached floor', failsWhen(null, { totalFloor: 60 })],
    ['a missing floor', failsWhen(null, { totalFloor: undefined })],
    ['a floor lowered with no decision', d.policyLoosenings(policy, { ...policy, totalFloor: 40 }).length > 0],
    ['a pattern dropped with no decision', d.policyLoosenings(policy, { ...policy, include: ['q/*.mjs'] }).length > 0],
  ];
  return cases.filter(([, ok]) => !ok).map(([name]) => `${name}: wrong verdict`);
}

// ── CLI ─────────────────────────────────────────────────────────────────────────────────────────

const USAGE = `Usage: coverage-gate.mjs --base <ref> | --floors-only | --selftest | --help
  --base <ref>    judge the change since the merge-base with <ref>, the floors, and any policy loosening
  --floors-only   judge the floors alone (a push to main has no change to judge)
Run the test targets first: this reads the lcov reports they write.
Exit: 0 pass · 1 a failure, or something needed is missing · 2 bad arguments`;

function parseArgs(argv) {
  const [mode, value, ...rest] = argv;
  if (mode === '--base' && value && !value.startsWith('--') && rest.length === 0) return { mode, base: value };
  if (['--floors-only', '--selftest', '--help'].includes(mode) && value === undefined) return { mode, base: null };
  throw new UsageError(`bad arguments: ${argv.join(' ') || '(none)'}\n${USAGE}`);
}

export function main(argv, { root = process.cwd() } = {}) {
  try {
    const { mode, base } = parseArgs(argv);
    if (mode === '--help') { console.log(USAGE); return 0; }
    if (mode === '--selftest') {
      const broken = coverageGateSelftest();
      for (const b of broken) console.error(`✗ coverage-gate --selftest: ${b}`);
      if (broken.length === 0) console.log('✓ coverage-gate --selftest passed');
      return broken.length ? 1 : 0;
    }
    const { failures, notes } = gate({ root, base });
    for (const n of notes) console.log(`[coverage-gate] ${n}`);
    for (const f of failures) console.log(`[coverage-gate] ✗ ${f}`);
    console.log(failures.length ? `[coverage-gate] ❌ ${failures.length} failure(s)` : '[coverage-gate] ✅ passed');
    return failures.length ? 1 : 0;
  } catch (e) {
    if (e instanceof UsageError) { console.error(e.message); return 2; }
    if (e instanceof GateError) { console.error(`[coverage-gate] ✗ ${e.message}`); return 1; }
    throw e;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
