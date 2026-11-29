// Guard (item #94): an Nx target that tells node --test to write a reporter file must create that file's folder
// itself, in an earlier command of the same target. node --test does not create a reporter destination's folder, so a
// target that relied on another target having created it (pdlc:test on scripts:test's coverage/) failed in a fresh
// checkout, run alone, for a reason that had nothing to do with the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const projects = globSync('**/project.json', { cwd: ROOT, exclude: (p) => /(^|\/)(node_modules|target|\.git)(\/|$)/.test(p) });

const commandsOf = (target) => {
  const o = target.options ?? {};
  const list = o.commands ?? (o.command ? [o.command] : []);
  return list.map((c) => (typeof c === 'string' ? c : c.command));
};
/** Folders a command creates: node's mkdirSync(…, { recursive: true }) or a shell mkdir -p. */
const created = (cmd) => [
  ...[...cmd.matchAll(/mkdirSync\(\s*['"]([^'"]+)['"]\s*,\s*\{\s*recursive:\s*true\s*\}/g)].map((m) => m[1]),
  ...[...cmd.matchAll(/\bmkdir -p ([^\s;&|]+)/g)].map((m) => m[1]),
];
const destinations = (cmd) =>
  [...cmd.matchAll(/--test-reporter-destination=("?)([^\s"]+)\1/g)].map((m) => m[2]).filter((d) => d !== 'stdout' && d !== 'stderr');

/** @returns {string[]} one line per reporter file whose folder the target does not create first */
export function uncreatedReportDirs(project) {
  const problems = [];
  for (const [name, target] of Object.entries(project.targets ?? {})) {
    const made = new Set(['.']);
    for (const cmd of commandsOf(target)) {
      for (const dest of destinations(cmd)) {
        const dir = posix.dirname(dest);
        if (![...made].some((m) => dir === m || dir.startsWith(`${m}/`) && m !== '.')) problems.push(`${project.name}:${name} writes ${dest} without creating ${dir}/ first`);
      }
      for (const d of created(cmd)) made.add(d.replace(/\/$/, ''));
    }
  }
  return problems;
}

test('the guard sees every Nx project, pdlc included', () => {
  assert.ok(projects.includes('mcp-servers/pdlc/project.json'), projects.join(', '));
});

test('the guard flags a reporter file whose folder nothing creates, and passes one created first', () => {
  const t = (commands) => ({ name: 'x', targets: { test: { options: { commands } } } });
  const write = 'node --test --test-reporter=lcov --test-reporter-destination=coverage/x.lcov a.test.mjs';
  assert.deepEqual(uncreatedReportDirs(t([write])), ['x:test writes coverage/x.lcov without creating coverage/ first']);
  assert.deepEqual(uncreatedReportDirs(t([`node -e "require('node:fs').mkdirSync('coverage', { recursive: true })"`, write])), []);
  assert.deepEqual(uncreatedReportDirs(t(['mkdir -p coverage', write])), []);
  assert.deepEqual(uncreatedReportDirs(t([write, 'mkdir -p coverage'])), ['x:test writes coverage/x.lcov without creating coverage/ first'], 'created too late');
  assert.deepEqual(uncreatedReportDirs(t(['node --test --test-reporter-destination=stdout a.test.mjs'])), []);
});

test('every Nx target creates the folder of each reporter file it writes (item #94)', () => {
  const problems = projects.flatMap((p) => uncreatedReportDirs(JSON.parse(readFileSync(`${ROOT}/${p}`, 'utf8'))));
  assert.deepEqual(problems, []);
});
