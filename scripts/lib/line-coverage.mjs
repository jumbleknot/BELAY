#!/usr/bin/env node
// Run a command and write which source lines its node processes ran, as lcov (feature 025).
//
//   node scripts/lib/line-coverage.mjs --policy <coverage-policy.yaml> --out <lcov> -- <command> [args…]
//
// WHY NOT NODE'S OWN LCOV: the test runner merges its processes' coverage in directory order, and the result depends on
// that order. Measured on Node 26: over scripts:test's 489 processes, 6 or 7 lines flip between covered and uncovered
// from run to run on identical code. A gate that names uncovered lines cannot stand on that. This takes the union
// instead (a line is covered when ANY process ran it), which no order can change; three runs gave identical reports.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, matchesGlob, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { isMain } from './is-main.mjs';

/**
 * Map<file, Map<line, 0|1>> over raw V8 coverage objects (the files NODE_V8_COVERAGE writes).
 * @param {Iterable<{result: object[]}>} raws
 * @param {{root: string, include: string[]}} scope repository-relative globs
 */
export function unionRawCoverage(raws, { root, include }) {
  const out = new Map();
  const sources = new Map();
  for (const { result } of raws) {
    for (const { url, functions } of result) {
      if (!url.startsWith('file:')) continue;
      const path = fileURLToPath(url.replace(/[?#].*$/, ''));
      const file = relative(root, path).replace(/\\/g, '/');
      if (!include.some((p) => matchesGlob(file, p))) continue;
      if (!sources.has(file)) sources.set(file, readFileSync(path, 'utf8'));
      const source = sources.get(file);
      // Paint the widest range first, so the innermost range has the last word on each character.
      const ran = new Uint8Array(source.length).fill(1);
      const ranges = functions.flatMap((f) => f.ranges).sort((a, b) => (b.endOffset - b.startOffset) - (a.endOffset - a.startOffset));
      for (const r of ranges) ran.fill(r.count > 0 ? 1 : 0, r.startOffset, r.endOffset);
      if (!out.has(file)) out.set(file, new Map());
      const lines = out.get(file);
      let at = 0;
      for (const [i, text] of source.split('\n').entries()) {
        const blank = text.trim() === '';
        let hit = blank;
        for (let k = 0; k < text.length && !hit; k += 1) hit = ran[at + k] === 1 && text[k].trim() !== '';
        lines.set(i + 1, hit || lines.get(i + 1) === 1 ? 1 : 0);
        at += text.length + 1;
      }
    }
  }
  return out;
}

export function toLcov(report) {
  return [...report].sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, lines]) => {
    const hit = [...lines.values()].filter(Boolean).length;
    return `SF:${file}\n${[...lines].map(([l, n]) => `DA:${l},${n}\n`).join('')}LF:${lines.size}\nLH:${hit}\nend_of_record\n`;
  }).join('');
}

/**
 * Run `command` with every node process under it measured, and write the union to `out`. The old report is deleted
 * first, so a run that dies leaves none rather than a stale one.
 * @returns {number} the command's exit code, or 1 when it passed but measured nothing
 */
export function runMeasured({ command, args, include, out, root, env = process.env }) {
  const report = resolve(root, out);
  rmSync(report, { force: true });
  const dir = mkdtempSync(join(tmpdir(), 'belay-v8-'));
  try {
    const r = spawnSync(command, args, { cwd: root, env: { ...env, NODE_V8_COVERAGE: dir }, stdio: 'inherit' });
    if (r.error) throw r.error;
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    // A generator: scripts:test leaves about 130 MB of raw files, so they are read one at a time.
    const raws = (function* read() { for (const f of files) yield JSON.parse(readFileSync(join(dir, f), 'utf8')); })();
    const lcov = toLcov(unionRawCoverage(raws, { root, include }));
    if (lcov === '') {
      console.error(`line-coverage: no process ran a module matching ${include.join(', ')}, so ${out} is not written`);
      return r.status || 1;
    }
    mkdirSync(dirname(report), { recursive: true });
    writeFileSync(report, lcov);
    return r.status ?? 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) {
  const [policyFlag, policy, outFlag, out, dashes, command, ...args] = process.argv.slice(2);
  if (policyFlag !== '--policy' || outFlag !== '--out' || dashes !== '--' || !command) {
    console.error('usage: line-coverage.mjs --policy <coverage-policy.yaml> --out <lcov> -- <command> [args…]');
    process.exitCode = 2;
  } else {
    const root = process.cwd();
    const { include } = parse(readFileSync(resolve(root, policy), 'utf8'));
    process.exitCode = runMeasured({ command, args, include, out, root });
  }
}
