// Feature 026: the auto-merge policy loader, its schema, and the eligibility rules
// (contracts/automerge-policy.md, data-model.md "Auto-merge policy", "Account settings", "Eligibility verdict").
// Pure functions over fixture policies: no forge, no network. The guard on the real policy file is
// dependency-automerge-policy.guard.test.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { loadPolicy, loadSchema, policyProblems, orderIndex } from '../lib/automerge-policy.mjs';

/** A valid policy: the contract's file with its placeholders filled in. Each test breaks one field of a copy. */
function validPolicy() {
  return {
    version: 1,
    description: 'fixture',
    accounts: { dependencyBot: 'bot-login', securityHeal: 'bot-login', automerge: 'merger-login', ciDigest: 'digest-login' },
    ledgerItem: 900,
    dashboardItem: 29,
    routineCap: 5,
    majors: 'never',
    eligible: [
      { id: 'security', branchPattern: '^renovate/.+-vulnerability$', author: 'dependencyBot', updateTypes: ['patch', 'minor'] },
      { id: 'security-heal', branch: 'security-heal/sca', author: 'securityHeal', updateTypes: [] },
      { id: 'pin-group', branch: 'renovate/pin-group', author: 'dependencyBot', updateTypes: ['patch', 'minor', 'digest', 'pinDigest', 'pin'] },
      { id: 'node-toolchain', branch: 'renovate/node-toolchain', author: 'dependencyBot', updateTypes: ['patch', 'minor'] },
      { id: 'patch-and-minor', branch: 'renovate/patch-and-minor', author: 'dependencyBot', updateTypes: ['patch', 'minor'] },
      { id: 'lock-file-maintenance', branch: 'renovate/lock-file-maintenance', author: 'dependencyBot', updateTypes: ['lockFileMaintenance'] },
    ],
    order: ['security', 'security-heal', 'pin-group', 'node-toolchain', 'patch-and-minor', 'lock-file-maintenance'],
    allowedPaths: ['package.json', 'pnpm-lock.yaml', '**/package.json', '**/pnpm-lock.yaml', '.devcontainer/toolchain.Dockerfile'],
    pinOnlyPaths: ['.forgejo/workflows/*.yml', 'scripts/install-trivy.mjs', '.devcontainer/*.Dockerfile'],
    deletionOnlyPaths: ['security/images/allowlist.yaml'],
    neverAutomerge: [
      '.forgejo/dependency-automerge-policy.json',
      'scripts/schemas/**',
      'renovate.json',
      '.forgejo/workflows/dependency-automerge.yml',
      'scripts/dependency-automerge.mjs',
      'scripts/dependency-batch.mjs',
      'scripts/lib/**',
      'security/**',
    ],
    neverPackages: ['github/spec-kit'],
  };
}

const problemsOf = (mutate) => {
  const p = validPolicy();
  mutate(p);
  return policyProblems(p);
};
const assertProblem = (problems, re) =>
  assert.ok(problems.some((m) => re.test(m)), `expected a problem matching ${re}, got:\n  ${problems.join('\n  ') || '(none)'}`);

describe('policy schema and policyProblems', () => {
  test('the valid fixture has no problems', () => {
    assert.deepEqual(policyProblems(validPolicy()), []);
  });

  test('the schema is loaded from scripts/schemas and is closed at the top level', () => {
    const schema = loadSchema();
    assert.equal(schema.additionalProperties, false);
    assert.equal(schema.properties.accounts.additionalProperties, false);
  });

  test('US1-AC3: majors may only be "never"', () => {
    assertProblem(problemsOf((p) => { p.majors = 'always'; }), /majors/);
  });

  test('major is never an admitted updateType', () => {
    assertProblem(problemsOf((p) => { p.eligible[4].updateTypes.push('major'); }), /updateTypes/);
  });

  test('US1-AC4: the self-exclusions are required in neverAutomerge', () => {
    for (const glob of ['.forgejo/dependency-automerge-policy.json', 'scripts/schemas/**', 'renovate.json', 'scripts/dependency-automerge.mjs', 'scripts/lib/**', '.forgejo/workflows/dependency-automerge.yml']) {
      const problems = problemsOf((p) => { p.neverAutomerge = p.neverAutomerge.filter((g) => g !== glob); });
      assertProblem(problems, /neverAutomerge/);
    }
  });

  test('a broader glob satisfies a self-exclusion (scripts/** covers scripts/lib/**)', () => {
    const problems = problemsOf((p) => {
      p.neverAutomerge = p.neverAutomerge.filter((g) => g !== 'scripts/lib/**' && g !== 'scripts/schemas/**').concat('scripts/**');
    });
    assert.deepEqual(problems, []);
  });

  test('US3-AC5: dependencyBot == automerge is refused', () => {
    assertProblem(problemsOf((p) => { p.accounts.automerge = p.accounts.dependencyBot; }), /dependencyBot.*automerge|automerge.*dependencyBot/);
  });

  test('automerge == ciDigest is refused', () => {
    assertProblem(problemsOf((p) => { p.accounts.ciDigest = p.accounts.automerge; }), /automerge.*ciDigest|ciDigest.*automerge/);
  });

  test('dependencyBot == ciDigest is refused', () => {
    assertProblem(problemsOf((p) => { p.accounts.ciDigest = p.accounts.dependencyBot; }), /dependencyBot.*ciDigest|ciDigest.*dependencyBot/);
  });

  test('securityHeal may equal dependencyBot (ADR-0007 token reuse)', () => {
    assert.equal(validPolicy().accounts.securityHeal, validPolicy().accounts.dependencyBot);
    assert.deepEqual(policyProblems(validPolicy()), []);
  });

  test('an account name outside the login pattern is refused', () => {
    assertProblem(problemsOf((p) => { p.accounts.ciDigest = '<owner of CI_DIGEST_TOKEN>'; }), /ciDigest/);
  });

  test('order must name exactly the eligible ids: a missing id', () => {
    assertProblem(problemsOf((p) => { p.order = p.order.filter((id) => id !== 'pin-group'); }), /order/);
  });

  test('order must name exactly the eligible ids: an unknown id', () => {
    assertProblem(problemsOf((p) => { p.order.splice(1, 0, 'ghost'); }), /order/);
  });

  test('order must name each id once', () => {
    assertProblem(problemsOf((p) => { p.order.splice(1, 0, 'security'); }), /order/);
  });

  test('lock-file-maintenance must be last in order', () => {
    assertProblem(problemsOf((p) => { p.order = ['lock-file-maintenance', ...p.order.filter((id) => id !== 'lock-file-maintenance')]; }), /lock-file-maintenance/);
  });

  test('ledgerItem 0 (the delivery placeholder) is a problem', () => {
    assertProblem(problemsOf((p) => { p.ledgerItem = 0; }), /ledgerItem/);
  });

  test('dashboardItem 0 (the delivery placeholder) is a problem', () => {
    assertProblem(problemsOf((p) => { p.dashboardItem = 0; }), /dashboardItem/);
  });

  test('an unknown top-level key is refused', () => {
    assertProblem(problemsOf((p) => { p.automergeEverything = true; }), /automergeEverything/);
  });

  test('an unknown key inside an eligible entry is refused', () => {
    assertProblem(problemsOf((p) => { p.eligible[0].automerge = true; }), /automerge/);
  });

  test('an eligible entry needs exactly one of branch and branchPattern', () => {
    assertProblem(problemsOf((p) => { p.eligible[2].branchPattern = '^renovate/pin-group$'; }), /eligible\[2\]/);
    assertProblem(problemsOf((p) => { delete p.eligible[2].branch; }), /eligible\[2\]/);
  });

  test('an eligible author must name a role that admits PRs', () => {
    assertProblem(problemsOf((p) => { p.eligible[0].author = 'automerge'; }), /author/);
  });

  test('a branchPattern that does not compile is a problem', () => {
    assertProblem(problemsOf((p) => { p.eligible[0].branchPattern = '^renovate/(unclosed'; }), /branchPattern/);
  });

  test('routineCap must be a positive integer', () => {
    assertProblem(problemsOf((p) => { p.routineCap = 0; }), /routineCap/);
    assertProblem(problemsOf((p) => { p.routineCap = 2.5; }), /routineCap/);
  });

  test('version must be 1', () => {
    assertProblem(problemsOf((p) => { p.version = 2; }), /version/);
  });

  test('a missing accounts role is refused', () => {
    assertProblem(problemsOf((p) => { delete p.accounts.ciDigest; }), /ciDigest/);
  });
});

describe('orderIndex', () => {
  test('gives each eligible id its position in order', () => {
    const p = validPolicy();
    assert.equal(orderIndex(p, 'security'), 0);
    assert.equal(orderIndex(p, 'lock-file-maintenance'), p.order.length - 1);
  });

  test('an id outside order sorts after every listed id', () => {
    assert.equal(orderIndex(validPolicy(), 'ghost'), Infinity);
  });
});

describe('loadPolicy', () => {
  test('reads and parses a policy file from a given root', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const root = mkdtempSync(join(tmpdir(), 'policy-'));
    mkdirSync(join(root, '.forgejo'));
    writeFileSync(join(root, '.forgejo/dependency-automerge-policy.json'), JSON.stringify(validPolicy()));
    assert.deepEqual(loadPolicy({ root }), validPolicy());
  });
});
