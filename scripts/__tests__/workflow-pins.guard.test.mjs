// Guard for the action and Node pins in every .forgejo/workflows/ file.
//
// It checks the SHAPE of each pin and that the workflows agree, never the current value. The dependency bot
// moves these pins, so a test naming one SHA or Node version fails every bot PR that moves it, and no rebase
// can fix that (PRs #139 and #141).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '.forgejo', 'workflows');

/** @returns {string[]} one problem per bad or disagreeing pin; `files` maps a file name to its YAML. */
function pinProblems(files) {
  const problems = [];
  const seen = new Map(); // what is pinned → value → where
  const note = (what, value, where) => {
    if (!seen.has(what)) seen.set(what, new Map());
    const values = seen.get(what);
    values.set(value, [...(values.get(value) ?? []), where]);
  };
  for (const [file, text] of Object.entries(files)) {
    for (const [id, job] of Object.entries(parse(text).jobs ?? {})) {
      const where = `${file}:${id}`;
      for (const { uses, with: inputs } of job.steps ?? []) {
        if (!uses || uses.startsWith('./')) continue;
        const [action, ref] = uses.split('@');
        if (/^[0-9a-f]{40}$/.test(ref ?? '')) note(action, ref, where);
        else problems.push(`${where}: ${uses} is not pinned to a full commit SHA`);
        if (action !== 'actions/setup-node') continue;
        const version = String(inputs?.['node-version'] ?? '');
        if (/^26\.\d+\.\d+$/.test(version)) note('node-version', version, where);
        else problems.push(`${where}: node-version "${version}" is not an exact 26.x.y`);
      }
    }
  }
  for (const [what, values] of seen) {
    if (values.size > 1) {
      problems.push(`${what} differs: ${[...values].map(([v, at]) => `${v} (${at.join(', ')})`).join(' vs ')}`);
    }
  }
  return problems;
}

test('every workflow action is pinned to one full SHA, and Node to one exact 26.x.y, repository-wide', () => {
  const names = readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f));
  const files = Object.fromEntries(names.map((f) => [f, readFileSync(join(DIR, f), 'utf8')]));
  assert.ok(names.includes('guardrails.yml') && names.includes('renovate.yml'), 'the workflows were not found, so nothing was checked');
  assert.deepEqual(pinProblems(files), []);
});

// The guard's own proof: it accepts what the bot does and rejects what it exists to stop.
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const wf = (ref = A, node = '26.13.1') =>
  `jobs:\n  j:\n    steps:\n      - uses: actions/setup-node@${ref}\n        with: { node-version: ${JSON.stringify(node)} }\n`;

test('a pin moved in every workflow at once is accepted', () => {
  assert.deepEqual(pinProblems({ 'a.yml': wf(B, '26.14.0'), 'b.yml': wf(B, '26.14.0') }), []);
});

for (const [name, files, expected] of [
  ['a tag instead of a SHA', { 'a.yml': wf('v7') }, /not pinned to a full commit SHA/],
  ['a shortened SHA', { 'a.yml': wf(A.slice(0, 12)) }, /not pinned to a full commit SHA/],
  ['a floating Node version', { 'a.yml': wf(A, '26') }, /not an exact 26/],
  ['another Node major', { 'a.yml': wf(A, '27.0.0') }, /not an exact 26/],
  ['no Node version', { 'a.yml': `jobs:\n  j:\n    steps:\n      - uses: actions/setup-node@${A}\n` }, /not an exact 26/],
  ['one action at two SHAs', { 'a.yml': wf(A), 'b.yml': wf(B) }, /setup-node differs/],
  ['two Node versions', { 'a.yml': wf(A), 'b.yml': wf(A, '26.14.0') }, /node-version differs/],
]) {
  test(`rejected: ${name}`, () => {
    const problems = pinProblems(files);
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0], expected);
  });
}
