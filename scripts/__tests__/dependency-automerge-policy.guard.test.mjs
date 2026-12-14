// Feature 026 (T019): the guard on the REAL policy file and on renovate.json (contracts/automerge-policy.md "Guards").
// The controller is the only automatic merger (FR-005): no renovate.json rule or block may set `automerge: true`,
// which replaces the old C1 boundary ("only patch and lock-file updates"). US1-AC4, US1-AC6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadPolicy, loadSchema, validateAgainstSchema, policyProblems, globMatch, SELF_EXCLUSIONS, PIN_ONLY_SELF_EXCLUSIONS, LAST_IN_ORDER } from '../lib/automerge-policy.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const policy = loadPolicy({ root: ROOT });

/**
 * Problems the delivered file is EXPECTED to carry until the owner steps fill its placeholders (T092). Once T092 lands,
 * this list becomes empty and the guard asserts a clean policy.
 */
const PLACEHOLDER_PROBLEMS = [/^\$\.accounts\.ciDigest: /, /^\$\.ledgerItem: /, /^\$\.dashboardItem: /];

/** Every place a renovate config object sets `automerge: true`, as a readable path. */
function automergeSettings(node, path = '') {
  if (Array.isArray(node)) return node.flatMap((v, i) => automergeSettings(v, `${path}[${i}]`));
  if (!node || typeof node !== 'object') return [];
  const here = node.automerge === true ? [`${path ? `${path}.` : ''}automerge${node.matchUpdateTypes ? ` (matchUpdateTypes ${node.matchUpdateTypes.join(',')})` : ''}`] : [];
  return here.concat(Object.entries(node).flatMap(([k, v]) => (k === 'automerge' ? [] : automergeSettings(v, path ? `${path}.${k}` : k))));
}

test('the policy file passes the schema, apart from its delivery placeholders', () => {
  const errs = validateAgainstSchema(policy, loadSchema({ root: ROOT }));
  const unexpected = errs.filter((e) => !PLACEHOLDER_PROBLEMS.some((re) => re.test(e)));
  assert.deepEqual(unexpected, []);
});

test('policyProblems reports only the placeholder problems (until T092 fills them)', () => {
  const problems = policyProblems(policy, loadSchema({ root: ROOT }));
  const unexpected = problems.filter((e) => !PLACEHOLDER_PROBLEMS.some((re) => re.test(e)));
  assert.deepEqual(unexpected, []);
  for (const re of PLACEHOLDER_PROBLEMS) {
    assert.ok(problems.some((p) => re.test(p)), `the placeholder ${re} is filled: update PLACEHOLDER_PROBLEMS in this guard (T092)`);
  }
});

test('US3-AC5: the account inequalities hold', () => {
  const { dependencyBot, automerge, ciDigest } = policy.accounts;
  assert.notEqual(dependencyBot, automerge, 'FR-013: the proposer never merges its own work');
  assert.notEqual(automerge, ciDigest);
  assert.notEqual(dependencyBot, ciDigest);
});

test('US1-AC4: the self-exclusions are in neverAutomerge', () => {
  for (const path of SELF_EXCLUSIONS) {
    assert.ok(policy.neverAutomerge.some((g) => globMatch(g, path)), `${path} is not covered by neverAutomerge`);
  }
});

test('the controller workflow is pin-only, never in neverAutomerge, so the pin-group can bump its action pins', () => {
  for (const path of PIN_ONLY_SELF_EXCLUSIONS) {
    assert.ok(!policy.neverAutomerge.some((g) => globMatch(g, path)), `${path} is in neverAutomerge: every action-pin PR would be refused`);
    assert.ok(policy.pinOnlyPaths.some((g) => globMatch(g, path)), `${path} is not covered by pinOnlyPaths: a non-pin edit could merge`);
  }
});

test('majors is "never"', () => {
  assert.equal(policy.majors, 'never');
  for (const e of policy.eligible) assert.ok(!e.updateTypes.includes('major'), `${e.id} admits majors`);
});

test('order ends with lock-file-maintenance', () => {
  assert.equal(policy.order.at(-1), LAST_IN_ORDER);
});

test('US1-AC6: no renovate.json rule or block sets automerge: true (the controller is the only merger, FR-005)', () => {
  const config = JSON.parse(readFileSync(resolve(ROOT, 'renovate.json'), 'utf8'));
  assert.deepEqual(automergeSettings(config), []);
});

// ── T039 (US3-AC3): an account is named in ONE place, the policy. A rename is one edit there; a literal login left in
//    a script would keep trusting (or acting as) the old account. Tests may name accounts; scripts read the policy. ──
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

function scriptFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === '__tests__' || e.name === 'node_modules') return [];
    const p = join(dir, e.name);
    return e.isDirectory() ? scriptFiles(p) : e.name.endsWith('.mjs') ? [p] : [];
  });
}

test('no script names a policy account literally: every login is read from the policy (US3-AC3)', () => {
  const ACCOUNT = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
  const names = [...new Set(['belay-renovate', 'belay-automerge', ...Object.values(policy.accounts).filter((v) => ACCOUNT.test(v))])];
  const quoted = new RegExp(`(['"\`])(${names.map((n) => n.replace(/[.]/g, '\\.')).join('|')})\\1`);
  const hits = [];
  for (const f of scriptFiles(join(ROOT, 'scripts'))) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (quoted.test(line)) hits.push(`${relative(ROOT, f)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(hits, [], `read the login from .forgejo/dependency-automerge-policy.json instead:\n  ${hits.join('\n  ')}`);
});
