// check-renovate-config.mjs (feature 011): the pin inventory, the policy rules C1–C11, and the run verdict.
// Pure where it can be: fixture trees in a temp dir, a config object, a parsed workflow object.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RENOVATE_VERSION, detectPins, classifyPins, loadExclusions, checkRules, judgeRun, publishVerdict, cronIntersects,
  renovateConfigSelftest, pinLineDetectors, resolveDep, loadTree,
} from '../check-renovate-config.mjs';

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'check-renovate-config.mjs');
const SHA40 = 'a'.repeat(40);
const SHA64 = 'b'.repeat(64);

function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'renovate-cfg-'));
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), text);
  }
  return root;
}

// A tree with one pin of every kind the detectors know (data-model.md, ManagedPin.kind).
const PIN_TREE = {
  '.forgejo/workflows/ci.yml': [
    'jobs:', '  a:', '    steps:',
    `      - uses: actions/checkout@${SHA40} # v7`,
    '      - uses: actions/setup-node@' + SHA40, '        with:', '          node-version: 26.13.1',
    '      # - uses: old/action@' + SHA40 + ' (a comment is not a pin)',
    '      - run: curl -LsSf https://astral.sh/uv/0.13.9/install.sh | sh',
  ].join('\n'),
  '.devcontainer/toolchain.Dockerfile': [
    `FROM node:26-bookworm@sha256:${SHA64}`,
    'ARG POWERSHELL_VERSION=7.6.5',
    'RUN curl https://sh.rustup.rs | sh -s -- --default-toolchain 1.100.0',
  ].join('\n'),
  'package.json': JSON.stringify({ packageManager: 'pnpm@12.21.0', engines: { node: '>=24' }, devDependencies: { nx: '24.0.6' } }, null, 2),
  'scripts/tool.mjs': [
    "export const SEMGREP_PIN = '1.185.0';",
    "export const RUSTUP_INIT_SHA256 = '" + SHA64 + "';",
    'export const TRIVY_PIN = Object.freeze({', "  version: '0.76.2',", "  sha256: '" + SHA64 + "',", '});',
    "const NOT_A_PIN = 'hello';",
  ].join('\n'),
  'scripts/__tests__/fixture.test.mjs': "export const FIXTURE_VERSION = '9.9.9';",
  '.specify/init-options.json': '{\n  "speckit_version": "1.4.2"\n}\n',
};

test('detectPins finds one pin of every kind, with file, 1-based line and the verbatim value', () => {
  const pins = detectPins(tree(PIN_TREE));
  const kinds = new Set(pins.map((p) => p.kind));
  for (const k of ['action-sha', 'node-version', 'image-digest', 'npm', 'package-manager', 'script-constant',
    'dockerfile-arg', 'installer-url', 'toolchain-flag', 'init-option']) {
    assert.ok(kinds.has(k), `no pin of kind ${k}`);
  }
  const nv = pins.find((p) => p.kind === 'node-version');
  assert.deepEqual([nv.file, nv.line, nv.value], ['.forgejo/workflows/ci.yml', 7, '26.13.1']);
});

test('detectPins skips comment lines and test fixtures', () => {
  const pins = detectPins(tree(PIN_TREE));
  assert.equal(pins.filter((p) => p.kind === 'action-sha').length, 2);
  assert.ok(!pins.some((p) => p.file.includes('__tests__')));
  assert.ok(!pins.some((p) => p.value === 'hello'));
});

test('detectPins marks a sha256 constant with checksumOf naming its pair', () => {
  const pins = detectPins(tree(PIN_TREE));
  const sums = pins.filter((p) => p.checksumOf).map((p) => p.checksumOf).sort();
  assert.deepEqual(sums, ['rustup-init', 'trivy']);
});

test('detectPins reads package.json dependencies, packageManager and engines', () => {
  const pins = detectPins(tree(PIN_TREE)).filter((p) => p.file === 'package.json');
  assert.deepEqual(pins.map((p) => `${p.kind}:${p.value}`).sort(), ['npm:24.0.6', 'npm:>=24', 'package-manager:pnpm@12.21.0']);
});

test('detectPins reports the frozen pin object\'s fields by name', () => {
  const pins = detectPins(tree(PIN_TREE)).filter((p) => p.file === 'scripts/tool.mjs');
  assert.deepEqual(pins.map((p) => p.name).sort(), ['RUSTUP_INIT_SHA256', 'SEMGREP_PIN', 'TRIVY_PIN.sha256', 'TRIVY_PIN.version']);
});

test('detectPins reads the Spec Kit version from init-options.json', () => {
  const pin = detectPins(tree(PIN_TREE)).find((p) => p.kind === 'init-option');
  assert.deepEqual([pin.file, pin.line, pin.value], ['.specify/init-options.json', 2, '1.4.2']);
});

// ── loadExclusions / checkRules scaffold ────────────────────────────────────────────────────────

const EXCL = "- file: 'a.txt'\n  match: 'foo'\n  reason: 'a fixture that tests the rule, not an install'\n  addedBy: 'claude (feature 011)'\n";

// Feature 026 (T010, US1-AC8): C6's per-line detectors, exported so the auto-merge policy's pinOnlyPaths rule judges
// a diff line with exactly the detectors C6 uses. One list, two readers: the two cannot drift.
const isPinLine = (file, line) => pinLineDetectors().some((d) => d.match(file, line).length > 0);

test('pinLineDetectors recognises an action SHA line in a workflow', () => {
  assert.ok(isPinLine('.forgejo/workflows/ci.yml', `      - uses: actions/checkout@${SHA40} # v7`));
});

test('pinLineDetectors recognises a node-version line in a workflow', () => {
  assert.ok(isPinLine('.forgejo/workflows/ci.yml', '          node-version: 26.14.0'));
});

test('pinLineDetectors recognises a FROM …@sha256 line', () => {
  assert.ok(isPinLine('.devcontainer/toolchain.Dockerfile', `FROM node:26-bookworm@sha256:${SHA64}`));
});

test('pinLineDetectors recognises a SEMGREP_PIN constant', () => {
  assert.ok(isPinLine('scripts/sast-scan.mjs', "export const SEMGREP_PIN = '1.186.0';"));
});

test('pinLineDetectors recognises an ARG …_VERSION line in a Dockerfile', () => {
  assert.ok(isPinLine('.devcontainer/toolchain.Dockerfile', 'ARG POWERSHELL_VERSION=7.7.0'));
});

test('pinLineDetectors recognises a versioned installer URL', () => {
  assert.ok(isPinLine('.forgejo/workflows/ci.yml', '      - run: curl -LsSf https://astral.sh/uv/0.13.9/install.sh | sh'));
});

test('pinLineDetectors recognises a frozen pin field (version / sha256) in a script', () => {
  assert.ok(isPinLine('scripts/install-trivy.mjs', "  version: '0.76.2',"));
  assert.ok(isPinLine('scripts/install-trivy.mjs', `  sha256: '${SHA64}',`));
});

test('pinLineDetectors rejects an ordinary code line, a run: line and a comment', () => {
  assert.ok(!isPinLine('scripts/install-trivy.mjs', "const NOT_A_PIN = 'hello';"));
  assert.ok(!isPinLine('.forgejo/workflows/ci.yml', '      - run: node scripts/check-everything.mjs'));
  assert.ok(!isPinLine('.forgejo/workflows/ci.yml', `      # - uses: old/action@${SHA40}`));
  assert.ok(!isPinLine('scripts/install-trivy.mjs', "  version: 'latest',"));
});

test('pinLineDetectors: a workflow-only detector does not fire outside a workflow', () => {
  assert.ok(!isPinLine('scripts/tool.mjs', '          node-version: 26.14.0'));
});

test('loadExclusions parses a valid exclusion list', () => {
  assert.deepEqual(loadExclusions(EXCL), [{ file: 'a.txt', match: 'foo', reason: 'a fixture that tests the rule, not an install', addedBy: 'claude (feature 011)' }]);
});

test('loadExclusions refuses a reason under 20 characters, naming the entry', () => {
  assert.throws(() => loadExclusions(EXCL.replace(/reason: '[^']+'/, "reason: 'too short'")), /reason.*20/);
});

test('loadExclusions refuses an entry missing file, match or addedBy', () => {
  const entry = { file: 'a.txt', match: 'foo', reason: 'a fixture that tests the rule, not an install', addedBy: 'claude' };
  for (const k of ['file', 'match', 'addedBy']) {
    const { [k]: _gone, ...rest } = entry;
    const text = Object.entries(rest).map(([key, val], i) => `${i ? '  ' : '- '}${key}: '${val}'`).join('\n') + '\n';
    assert.throws(() => loadExclusions(text), new RegExp(k), k);
  }
});

test('checkRules scaffold: returns sorted { rule, file, detail } and nothing for a compliant fixture', () => {
  const v = checkRules({ ...good(), only: [] });
  assert.deepEqual(v, []);
});

// ── the fixtures for the rules ──────────────────────────────────────────────────────────────────

// FR-056 (amendment 2026-12-24): the window is one clock hour.
const WINDOW = '* 5 * * 3';
// Feature 026 (R8): the pin group and the patch-and-minor group come before every hold and approval; the lockstep
// groups keep their own PRs; a digest rule after the lockstep groups puts every digest in the pin group; prPriority
// follows the policy's order, with lock-file maintenance lowest. Indices below are referenced by the tests.
const LOCKSTEP_NEGATIONS = ['!node', '!nx', '!/^@nx\\//', '!rust', '!astral-sh/uv', '!github/spec-kit'];
function goodConfig() {
  return {
    timezone: 'UTC',
    schedule: [WINDOW],
    prHourlyLimit: 5,
    prConcurrentLimit: 6,
    osvVulnerabilityAlerts: true,
    vulnerabilityAlerts: { labels: ['security'], schedule: [], minimumReleaseAge: '12 hours' },
    rebaseWhen: 'behind-base-branch',
    lockFileMaintenance: { enabled: true, schedule: [WINDOW] },
    dependencyDashboard: { enabled: true, labels: ['status/bot-managed'] },
    customManagers: [],
    packageRules: [
      /* 0 */ { matchPackageNames: ['*'], minimumReleaseAge: '3 days' },
      /* 1 */ { matchUpdateTypes: ['lockFileMaintenance'], prPriority: -1 },
      /* 2 */ { matchManagers: ['github-actions', 'custom.regex'], matchUpdateTypes: ['patch', 'minor', 'digest', 'pinDigest', 'pin'],
        matchDepNames: ['*', ...LOCKSTEP_NEGATIONS, '!renovate'], groupName: 'pin group', prPriority: 4 },
      /* 3 */ { matchManagers: ['npm'], matchUpdateTypes: ['patch', 'minor'], matchPackageNames: ['*', '!nx', '!/^@nx\\//'], groupName: 'patch and minor', prPriority: 2 },
      /* 4 */ { matchDepNames: ['node'], groupName: 'node toolchain', prPriority: 3 },
      /* 5 */ { matchManagers: ['npm', 'custom.regex'], matchPackageNames: ['nx', '/^@nx\\//'], groupName: 'nx', prPriority: 3 },
      /* 6 */ { matchDepNames: ['rust'], groupName: 'rust toolchain', prPriority: 3 },
      /* 7 */ { matchDepNames: ['astral-sh/uv'], groupName: 'uv', prPriority: 3 },
      /* 8 */ { matchDepNames: ['github/spec-kit'], groupName: 'spec kit', prPriority: 1, dependencyDashboardApproval: true,
        description: 'Why: needs specify integration upgrade. Re-check: never, it is the procedure.' },
      /* 9 */ { matchUpdateTypes: ['digest', 'pinDigest'], groupName: 'pin group', prPriority: 4 },
      /* 10 */ { matchDatasources: ['docker'], matchUpdateTypes: ['pinDigest', 'digest'], minimumReleaseAgeBehaviour: 'timestamp-optional' },
      /* 11 */ { matchManagers: ['github-actions'], matchUpdateTypes: ['pinDigest', 'digest'], minimumReleaseAgeBehaviour: 'timestamp-optional' },
      /* 12 */ { matchUpdateTypes: ['major'], dependencyDashboardApproval: true, description: 'Why: every major is toolchain. Re-check: never.' },
      /* 13 */ { matchPackageNames: ['actions/upload-artifact'], allowedVersions: '<4',
        description: 'Why: Forgejo rejects v4. Tracked in item #62. Re-check: a Forgejo release with the v4 API.' },
    ],
  };
}
/** The merging policy the rules read (feature 026): routineCap, order, eligible branches, neverPackages. */
function fixturePolicy() {
  const e = (id, extra = {}) => ({ id, branch: `renovate/${id}`, author: 'dependencyBot', updateTypes: ['patch', 'minor'], ...extra });
  return {
    version: 1,
    accounts: { dependencyBot: 'bot', securityHeal: 'bot', automerge: 'merger', ciDigest: 'digest' },
    ledgerItem: 1, dashboardItem: 2, routineCap: 5, majors: 'never',
    eligible: [
      { id: 'security', branchPattern: '^renovate/.+-vulnerability$', author: 'dependencyBot', updateTypes: ['patch', 'minor'] },
      { id: 'security-heal', branch: 'security-heal/sca', author: 'securityHeal', updateTypes: [] },
      e('pin-group', { updateTypes: ['patch', 'minor', 'digest', 'pinDigest', 'pin'] }), e('node-toolchain'), e('nx'), e('rust-toolchain'), e('uv'),
      e('patch-and-minor'), e('lock-file-maintenance', { updateTypes: ['lockFileMaintenance'] }),
    ],
    order: ['security', 'security-heal', 'pin-group', 'node-toolchain', 'nx', 'rust-toolchain', 'uv', 'patch-and-minor', 'lock-file-maintenance'],
    allowedPaths: ['pnpm-lock.yaml'], pinOnlyPaths: ['.forgejo/workflows/*.yml'], deletionOnlyPaths: [],
    neverAutomerge: ['renovate.json', 'scripts/check-renovate-config.mjs', 'scripts/lib/**'],
    neverPackages: ['github/spec-kit'],
  };
}
function goodWorkflow() {
  return {
    on: { schedule: [{ cron: '17 1,7,13,19 * * *' }, { cron: '0 5 * * 3' }] },
    jobs: { renovate: { steps: [
      { run: 'bash scripts/ci-log-step.sh renovate-install-pnpm bash scripts/install-pnpm.sh' },
      { env: { RENOVATE_ALLOWED_COMMANDS: '["^node scripts/refresh-pin-checksum\\\\.mjs (trivy|rustup-init|cargo-audit|pwsh)$", "^node scripts/discharge-allowlist\\\\.mjs$"]' }, run: 'x' },
    ] } },
  };
}
// The four checksum-guarded tools' constants, so C8's parity half (feature 026, FR-026) finds each pair's sha256.
const PAIR_TREE = {
  'scripts/install-trivy.mjs': ['export const TRIVY_PIN = Object.freeze({', "  version: '0.76.2',", `  sha256: '${SHA64}',`, '});'].join('\n'),
  'scripts/sast-prepare.mjs': [`export const RUSTUP_INIT_SHA256 = '${SHA64}';`, `export const CARGO_AUDIT_SHA256 = '${SHA64}';`].join('\n'),
  'scripts/install-pwsh.mjs': ['export const PWSH_PIN = Object.freeze({', "  version: '7.6.5',", `  sha256: '${SHA64}',`, '});'].join('\n'),
};
const good = (over = {}) => ({ config: goodConfig(), workflow: goodWorkflow(), root: tree({ 'pnpm-lock.yaml': '', ...PAIR_TREE }), exclusions: [], policy: fixturePolicy(), ...over });
const rulesOf = (v, id) => v.filter((x) => x.rule === id);
const run = (id, mutate) => { const ctx = good(); mutate?.(ctx); return rulesOf(checkRules({ ...ctx, only: [id] }), id); };

// ── judgeRun (RunVerdict) ───────────────────────────────────────────────────────────────────────

const finished = (result, over = {}) => ({ level: 30, msg: 'Repository finished', repository: 'jumbleknot/BELAY', result, ...over });

test('judgeRun passes done, no-work and not-scheduled', () => {
  for (const r of ['done', 'no-work', 'not-scheduled']) assert.equal(judgeRun([finished(r)]).ok, true, r);
});

test('judgeRun fails any other result by name', () => {
  const v = judgeRun([finished('disabled')]);
  assert.equal(v.ok, false);
  assert.match(v.reason, /disabled/);
});

test('judgeRun fails on one ERROR record', () => {
  const v = judgeRun([{ level: 50, msg: 'Repository has invalid config' }, finished('done')]);
  assert.equal(v.ok, false);
  assert.match(v.reason, /invalid config/);
});

test('judgeRun fails when the run never reached the repository', () => {
  const v = judgeRun([{ level: 30, msg: 'Renovate started' }]);
  assert.equal(v.ok, false);
  assert.match(v.reason, /never reached the repository/);
});

test('judgeRun fails an empty log as "the run produced no log"', () => {
  assert.match(judgeRun([]).reason, /the run produced no log/);
});

test('judgeRun fails a WARN that reports a refused lookup or credential', () => {
  for (const msg of ['Failed to look up docker package node', 'Response code 401 (Unauthorized)', 'authentication failure']) {
    assert.equal(judgeRun([{ level: 40, msg }, finished('done')]).ok, false, msg);
  }
});

test('judgeRun ignores a WARN that is not a refusal (a remapped message is INFO and never counted)', () => {
  assert.equal(judgeRun([{ level: 40, msg: 'Branch is not pending' }, { level: 30, msg: 'did not have a releaseTimestamp' }, finished('done')]).ok, true);
});

test('judgeRun publishVerdict posts renovate/verdict with GITHUB_TOKEN to the run commit', async () => {
  const calls = [];
  const env = { GITHUB_TOKEN: 't0k', GITHUB_SERVER_URL: 'https://forge.example', GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: 'c'.repeat(40) };
  const rc = await publishVerdict({ ok: true, line: '✅ renovate run: done' }, { env, fetch: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 201 }; }, log: () => {} });
  assert.equal(rc, 0);
  assert.equal(calls[0].url, `https://forge.example/api/v1/repos/o/r/statuses/${'c'.repeat(40)}`);
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual([body.context, body.state], ['renovate/verdict', 'success']);
  assert.equal(calls[0].init.headers.Authorization, 'token t0k');
});

test('judgeRun publishVerdict: a refused post is reported and returns non-zero, without throwing', async () => {
  const env = { GITHUB_TOKEN: 't', GITHUB_SERVER_URL: 'https://f', GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: 'c' };
  const errors = [];
  const rc = await publishVerdict({ ok: false, line: '❌ x' }, { env, fetch: async () => ({ ok: false, status: 403 }), log: () => {}, error: (m) => errors.push(m) });
  assert.equal(rc, 1);
  assert.match(errors.join(), /403/);
});

// ── C3: the security channel ────────────────────────────────────────────────────────────────────

test('C3 passes the planned security settings', () => assert.deepEqual(run('C3'), []));
test('C3 fails when vulnerabilityAlerts has a schedule', () => assert.equal(run('C3', (c) => { c.config.vulnerabilityAlerts.schedule = [WINDOW]; }).length, 1));
test('C3 fails when the security age is not shorter than the routine one', () => {
  const v = run('C3', (c) => { c.config.vulnerabilityAlerts.minimumReleaseAge = '3 days'; });
  assert.ok(v.some((x) => /must be shorter/.test(x.detail)));
});
test('C3 fails without osvVulnerabilityAlerts', () => assert.equal(run('C3', (c) => { delete c.config.osvVulnerabilityAlerts; }).length, 1));
test('C3 fails when the worst-case delay exceeds 24 hours', () => {
  const v = run('C3', (c) => { c.workflow.on.schedule[0].cron = '17 1 * * *'; });
  assert.equal(v.length, 1);
  assert.match(v[0].detail, /36h|worst/);
});

test('print-renovate-version prints exactly RENOVATE_VERSION', () => {
  const r = spawnSync(process.execPath, [CLI, '--print-renovate-version'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), RENOVATE_VERSION);
});

// ── C2: the window and the crons ────────────────────────────────────────────────────────────────

test('cronIntersects: the window cron lands in the window', () => assert.equal(cronIntersects(WINDOW, '0 5 * * 3'), true));
test('cronIntersects: 03:00 Wednesday does not', () => assert.equal(cronIntersects(WINDOW, '0 3 * * 3'), false));
test('cronIntersects: lists, ranges and steps', () => {
  assert.equal(cronIntersects('* 5-6 * * 3', '17 1,7,13,19 * * *'), false);
  assert.equal(cronIntersects('*/15 6 * * 1-5', '30 6 * * 3'), true);
});
test('C2 passes the planned window and crons', () => assert.deepEqual(run('C2'), []));
test('C2 fails a lockFileMaintenance with no schedule, naming the preset default', () => {
  const v = run('C2', (c) => { delete c.config.lockFileMaintenance.schedule; });
  assert.match(v[0].detail, /before 4am on monday|preset/);
});
test('C2 fails a packageRules schedule that meets no cron', () => assert.equal(run('C2', (c) => { c.config.packageRules[0].schedule = ['* 9 * * 1']; }).length, 1));
test('C2 fails when the window cron does not land in the window', () => assert.ok(run('C2', (c) => { c.config.schedule = ['* 5-6 * * 4']; c.config.lockFileMaintenance.schedule = ['* 5-6 * * 4']; }).length >= 1));
test('C2 fails a security cron inside the window', () => assert.equal(run('C2', (c) => { c.workflow.on.schedule[0].cron = '17 5 * * *'; }).length, 1));
test('C2 fails a timezone other than UTC', () => assert.equal(run('C2', (c) => { c.config.timezone = 'America/New_York'; }).length, 1));

// ── C4, C5: limits, priority, lock-file toolchains ──────────────────────────────────────────────

test('C4 passes the planned limits and priorities', () => assert.deepEqual(run('C4'), []));
test('C4 fails prConcurrentLimit not above prHourlyLimit', () => assert.equal(run('C4', (c) => { c.config.prConcurrentLimit = 4; }).length, 1));
test('C4 fails a prPriority set inside lockFileMaintenance (Renovate ignores it there)', () => assert.equal(run('C4', (c) => { c.config.lockFileMaintenance.prPriority = 5; }).length, 1));
test('C4 fails a groupName rule without prPriority', () => assert.equal(run('C4', (c) => { delete c.config.packageRules[4].prPriority; }).length, 1));
// Feature 026 (contracts/renovate-config-rules.md C4): the limit is the policy's routineCap, the priorities follow the
// policy's order with lock-file maintenance lowest, and the group rules sit before every hold and approval.
test('C4 fails a prHourlyLimit other than the policy\'s routineCap (US4-AC1)', () => {
  const v = run('C4', (c) => { c.config.prHourlyLimit = 4; });
  assert.equal(v.length, 1);
  assert.match(v[0].detail, /prHourlyLimit \(4\).*routineCap \(5\)/);
});
// Feature 026 amendment 2026-12-24 (FR-056, item #174): the controller starts bot runs inside the window, so a window that
// spans two clock hours gets two hourly budgets. On 2026-12-23 it opened 6 routine PRs against a cap of 5.
test('C4 fails a routine window that spans two clock hours, at the top level, naming the cap (FR-056)', () => {
  const v = run('C4', (c) => { c.config.schedule = ['* 5-6 * * 3']; });
  assert.equal(v.length, 1, JSON.stringify(v));
  assert.match(v[0].detail, /schedule "\* 5-6 \* \* 3" spans 2 clock hours/);
  assert.match(v[0].detail, /routineCap/);
});
test('C4 fails a lock-file maintenance schedule that spans two clock hours (FR-056)', () => {
  const v = run('C4', (c) => { c.config.lockFileMaintenance.schedule = ['* 5,7 * * 3']; });
  assert.equal(v.length, 1, JSON.stringify(v));
  assert.match(v[0].detail, /lockFileMaintenance\.schedule/);
});
test('C4 passes the real tree: the window is one clock hour (FR-056)', () => {
  assert.deepEqual(rulesOf(checkRules({ ...loadTree(), only: ['C4'] }), 'C4'), []);
});
test('C4 fails lock-file maintenance that is not the lowest priority (US4-AC6)', () => {
  const v = run('C4', (c) => { c.config.packageRules[1].prPriority = 5; });
  assert.ok(v.some((x) => /lockFileMaintenance.*lowest/.test(x.detail)), v.map((x) => x.detail).join('\n'));
});
test('C4 fails priorities that do not follow the policy\'s order (US4-AC7)', () => {
  const v = run('C4', (c) => { c.config.packageRules[3].prPriority = 9; });
  assert.ok(v.some((x) => /order.*patch-and-minor/.test(x.detail)), v.map((x) => x.detail).join('\n'));
});
test('C4 fails a group rule placed after a hold or approval, which it would override (US4-AC5)', () => {
  const v = run('C4', (c) => { const hold = c.config.packageRules.splice(13, 1)[0]; c.config.packageRules.splice(2, 0, hold); });
  assert.ok(v.some((x) => /before every hold/.test(x.detail)), v.map((x) => x.detail).join('\n'));
});
test('C5 fails a tracked lock file whose toolchain the workflow does not install', () => {
  assert.equal(run('C5', (c) => { c.workflow.jobs.renovate.steps[0].run = 'echo'; }).length, 1);
  assert.deepEqual(run('C5'), []);
});

// ── C10 and the cooling-off ─────────────────────────────────────────────────────────────────────

test('C10 passes the planned lockstep groups', () => assert.deepEqual(run('C10'), []));
test('C10 fails a lockstep group that is missing', () => assert.equal(run('C10', (c) => { c.config.packageRules.splice(6, 1); }).length, 1));
test('C10 fails a group whose matchers miss a member (nx without @nx/*)', () => assert.equal(run('C10', (c) => { c.config.packageRules[5].matchPackageNames = ['nx']; }).length, 1));
test('cooling-off fails a routine minimumReleaseAge other than 3 days', () => assert.equal(run('C10', (c) => { c.config.packageRules[0].minimumReleaseAge = '1 day'; }).length, 1));
test('cooling-off fails docker digest updates without timestamp-optional', () => assert.equal(run('C10', (c) => { c.config.packageRules.splice(10, 1); }).length, 1));
// Feature 026 (C10 amended): the pin group never takes a lockstep member's version update (US4-AC3), and every digest
// update lands in the pin group, never in a version group (MCM's de-duplication trap; US4-AC2).
test('C10 fails a pin group that takes a lockstep member\'s version update', () => {
  // Without its negations AND after the lockstep rules (last match wins), the pin group takes their members.
  const v = run('C10', (c) => { const pin = c.config.packageRules.splice(2, 1)[0]; pin.matchDepNames = ['*']; c.config.packageRules.splice(8, 0, pin); });
  assert.ok(v.some((x) => /pin group.*node toolchain|lockstep.*pin group/.test(x.detail)), v.map((x) => x.detail).join('\n'));
});
test('C10 fails a digest update that resolves to a version group, not the pin group', () => {
  const v = run('C10', (c) => { c.config.packageRules.splice(9, 1); });
  assert.ok(v.some((x) => /digest.*node.*node toolchain/.test(x.detail)), v.map((x) => x.detail).join('\n'));
});
test('cooling-off fails action digest updates without timestamp-optional', () => {
  const v = run('C10', (c) => { c.config.packageRules = c.config.packageRules.filter((r) => !(r.matchManagers?.includes('github-actions') && r.minimumReleaseAgeBehaviour)); });
  assert.equal(v.length, 1);
  assert.match(v[0].detail, /^github-actions /);
});

// ── classifyPins and C6 ─────────────────────────────────────────────────────────────────────────

const SEMGREP_MGR = { customType: 'regex', managerFilePatterns: ['/^scripts\\/tool\\.mjs$/'], matchStrings: ["SEMGREP_PIN = '(?<currentValue>[\\d.]+)'"], depNameTemplate: 'semgrep', datasourceTemplate: 'pypi' };
const c6ctx = (over = {}) => {
  const root = tree({ 'scripts/tool.mjs': "export const SEMGREP_PIN = '1.185.0';\n", 'a.txt': `img@sha256:${SHA64}\n`,
    '.forgejo/workflows/w.yml': `      - uses: actions/checkout@${SHA40}\n`, 'pnpm-lock.yaml': '' });
  const ctx = good({ root });
  ctx.config.customManagers = [structuredClone(SEMGREP_MGR)];
  ctx.exclusions = [{ file: 'a.txt', match: 'img@sha256', reason: 'a fixture line that only looks like an image pin', addedBy: 't' }];
  return { ...ctx, ...over };
};

test('classifyPins: built-in, custom and excluded', () => {
  const ctx = c6ctx();
  const pins = classifyPins(detectPins(ctx.root), ctx.config, ctx.exclusions, ctx.root);
  const by = Object.fromEntries(pins.map((p) => [p.file, p.managedBy]));
  assert.deepEqual(by, { 'scripts/tool.mjs': 'custom:0', 'a.txt': 'excluded', '.forgejo/workflows/w.yml': 'builtin:github-actions' });
});
test('C6 passes when every pin is managed or excluded', () => assert.deepEqual(rulesOf(checkRules({ ...c6ctx(), only: ['C6'] }), 'C6'), []));
test('C6 fails an uncovered pin, naming its file and line', () => {
  const ctx = c6ctx(); ctx.config.customManagers = [];
  const v = rulesOf(checkRules({ ...ctx, only: ['C6'] }), 'C6');
  assert.ok(v.some((x) => x.file === 'scripts/tool.mjs:1'));
});
test('C6 fails a manager using fileMatch', () => {
  const ctx = c6ctx(); ctx.config.customManagers[0].fileMatch = ['x'];
  assert.ok(rulesOf(checkRules({ ...ctx, only: ['C6'] }), 'C6').some((x) => /fileMatch/.test(x.detail)));
});
test('C6 fails a manager that captures nothing', () => {
  const ctx = c6ctx(); ctx.config.customManagers.push({ ...SEMGREP_MGR, matchStrings: ["NOPE = '(?<currentValue>x)'"] });
  assert.ok(rulesOf(checkRules({ ...ctx, only: ['C6'] }), 'C6').some((x) => /captures nothing/.test(x.detail)));
});
test('C6 fails a stale exclusion that matches no pin', () => {
  const ctx = c6ctx(); ctx.exclusions.push({ file: 'a.txt', match: 'zzz', reason: 'stale on purpose for this test', addedBy: 't' });
  assert.ok(rulesOf(checkRules({ ...ctx, only: ['C6'] }), 'C6').some((x) => /stale/.test(x.detail)));
});
// 2026-12-20 rehearsal of the node:26-bookworm re-pin: the discharge empties security/images/allowlist.yaml, and the
// exclusion that covered its image keys went stale, failing C6 (so scripts:lint, so guardrails) on the very PR the
// discharge exists to let merge. The allowlist's image lines are scanner keys, not installs; check-allowlist-pins
// (FR-046) ties each to a pin elsewhere. So C6 does not inventory the file at all.
const ALLOWLIST_ENTRY = `- image: 'node:26-bookworm@sha256:${SHA64}'\n  id: 'CVE-2026-1'\n`;
test('C6: an image key in security/images/allowlist.yaml is not a pin, and needs no exclusion', () => {
  const ctx = c6ctx();
  mkdirSync(join(ctx.root, 'security/images'), { recursive: true });
  writeFileSync(join(ctx.root, 'security/images/allowlist.yaml'), ALLOWLIST_ENTRY);
  assert.ok(!detectPins(ctx.root).some((p) => p.file === 'security/images/allowlist.yaml'));
  assert.deepEqual(rulesOf(checkRules({ ...ctx, only: ['C6'] }), 'C6'), []);
});
test('C6 passes when the discharge has emptied the allowlist', () => {
  const ctx = c6ctx();
  mkdirSync(join(ctx.root, 'security/images'), { recursive: true });
  writeFileSync(join(ctx.root, 'security/images/allowlist.yaml'), '# entries: none\n');
  assert.deepEqual(rulesOf(checkRules({ ...ctx, only: ['C6'] }), 'C6'), []);
});
test('the real exclusions list carries no entry for the image allowlist (C6 never reads that file)', () => {
  const real = readFileSync(resolve(dirname(CLI), '..', 'security/dependencies/unmanaged-pins.yaml'), 'utf8');
  assert.doesNotMatch(real, /file: 'security\/images\/allowlist\.yaml'/);
});

test('C6 fails a glob managerFilePattern (only the /regex/ form can be checked offline)', () => {
  const ctx = c6ctx(); ctx.config.customManagers[0].managerFilePatterns = ['scripts/*.mjs'];
  assert.ok(rulesOf(checkRules({ ...ctx, only: ['C6'] }), 'C6').some((x) => /regex/.test(x.detail)));
});

// ── C8: version-and-checksum pairs ──────────────────────────────────────────────────────────────

const PAIR_FILE = { trivy: 'scripts/install-trivy.mjs', 'rustup-init': 'scripts/sast-prepare.mjs', 'cargo-audit': 'scripts/sast-prepare.mjs', pwsh: 'scripts/install-pwsh.mjs' };
const pairRules = () => ['trivy', 'rustup-init', 'cargo-audit', 'pwsh'].map((pin) => ({
  matchDepNames: [pin], postUpgradeTasks: { commands: [`node scripts/refresh-pin-checksum.mjs ${pin}`],
    fileFilters: [PAIR_FILE[pin]], executionMode: 'update' },
}));
// Feature 026 amendment (2026-12-18): a base-image re-pin strands its allowlist entry, and check-allowlist-pins then
// fails the PR until a person deletes it. Every Docker update runs scripts/discharge-allowlist.mjs, which deletes the
// stranded entries, so the re-pin heals without a person; the controller merges it only when image-scan's sweep passed.
const DISCHARGE = 'node scripts/discharge-allowlist.mjs';
const dischargeRule = () => ({ matchDatasources: ['docker'], postUpgradeTasks: { commands: [DISCHARGE], fileFilters: ['security/images/allowlist.yaml'], executionMode: 'update' } });
const c8Rules = () => [...pairRules(), dischargeRule()];
test('C8 passes when each pair has its post-upgrade task, and Docker updates discharge the allowlist, all allowed by the workflow', () => {
  assert.deepEqual(run('C8', (c) => c.config.packageRules.push(...c8Rules())), []);
});
test('C8 fails when no Docker rule runs the allowlist discharge, naming it', () => {
  const v = run('C8', (c) => c.config.packageRules.push(...pairRules()));
  assert.equal(v.length, 1, JSON.stringify(v));
  assert.match(v[0].detail, /discharge-allowlist/);
});
test('C8 fails a discharge rule narrowed to some images, or one that cannot write the allowlist', () => {
  const narrowed = run('C8', (c) => { const d = dischargeRule(); d.matchDepNames = ['node']; c.config.packageRules.push(...pairRules(), d); });
  assert.ok(narrowed.some((x) => /discharge-allowlist/.test(x.detail)), JSON.stringify(narrowed));
  const noFilter = run('C8', (c) => { const d = dischargeRule(); d.postUpgradeTasks.fileFilters = []; c.config.packageRules.push(...pairRules(), d); });
  assert.ok(noFilter.some((x) => /discharge-allowlist/.test(x.detail)), JSON.stringify(noFilter));
});
test('C8 fails the discharge when the workflow does not allow it', () => {
  const v = run('C8', (c) => { c.config.packageRules.push(...c8Rules()); c.workflow.jobs.renovate.steps[1].env.RENOVATE_ALLOWED_COMMANDS = '["^node scripts/refresh-pin-checksum\\\\.mjs (trivy|rustup-init|cargo-audit|pwsh)$"]'; });
  assert.equal(v.length, 1, JSON.stringify(v));
  assert.match(v[0].detail, /discharge-allowlist.*RENOVATE_ALLOWED_COMMANDS/);
});
test('C8 fails when the pwsh pair (feature 016) has no post-upgrade task', () => {
  const v = run('C8', (c) => c.config.packageRules.push(...pairRules().filter((r) => r.matchDepNames[0] !== 'pwsh'), dischargeRule()));
  assert.ok(v.some((x) => /pwsh/.test(x.detail)), JSON.stringify(v));
});
test('C8 fails a pair with no post-upgrade task', () => {
  assert.equal(run('C8', (c) => c.config.packageRules.push(...pairRules().slice(1), dischargeRule())).length, 1);
});
test('C8 fails a command other than the refresh script', () => {
  const v = run('C8', (c) => { const r = c8Rules(); r[0].postUpgradeTasks.commands = ['sh -c evil']; c.config.packageRules.push(...r); });
  assert.ok(v.some((x) => /trivy/.test(x.detail)));
});
test('C8 fails a command the workflow does not allow', () => {
  assert.equal(run('C8', (c) => { c.config.packageRules.push(...c8Rules()); c.workflow.jobs.renovate.steps[1].env.RENOVATE_ALLOWED_COMMANDS = '["^node scripts/refresh-pin-checksum\\\\.mjs trivy$"]'; }).length, 4,
    'one violation for each task the workflow does not allow: rustup-init, cargo-audit, pwsh and the allowlist discharge');
});

// Feature 026 (T060, FR-026, US6-AC9): the checksum guard and the automatic refresh cover the same tools. Every
// sha256 constant in the tree has a CHECKSUM_PAIRS entry, and every entry's constant is in the tree.
test('C8 fails a sha256 constant that no CHECKSUM_PAIRS entry refreshes, naming the tool', () => {
  const v = run('C8', (c) => {
    c.config.packageRules.push(...c8Rules());
    c.root = tree({ 'pnpm-lock.yaml': '', ...PAIR_TREE, 'scripts/install-gitleaks.mjs': `export const GITLEAKS_SHA256 = '${SHA64}';` });
  });
  assert.equal(v.length, 1, JSON.stringify(v));
  assert.match(v[0].detail, /gitleaks/, 'the violation names the tool');
  assert.match(v[0].file, /^scripts\/install-gitleaks\.mjs:1$/);
});
test('C8 fails a frozen pin object whose sha256 field no pair refreshes', () => {
  const v = run('C8', (c) => {
    c.config.packageRules.push(...c8Rules());
    c.root = tree({ 'pnpm-lock.yaml': '', ...PAIR_TREE, 'scripts/install-grype.mjs': ['export const GRYPE_PIN = Object.freeze({', "  version: '1.0.0',", `  sha256: '${SHA64}',`, '});'].join('\n') });
  });
  assert.ok(v.some((x) => /grype/.test(x.detail)), JSON.stringify(v));
});
test('C8 fails a CHECKSUM_PAIRS entry whose constant is missing from its file, naming the tool', () => {
  const v = run('C8', (c) => {
    c.config.packageRules.push(...c8Rules());
    c.root = tree({ 'pnpm-lock.yaml': '', ...PAIR_TREE, 'scripts/sast-prepare.mjs': `export const RUSTUP_INIT_SHA256 = '${SHA64}';` });
  });
  assert.equal(v.length, 1, JSON.stringify(v));
  assert.match(v[0].detail, /cargo-audit/);
  assert.match(v[0].detail, /CARGO_AUDIT_SHA256/);
});
// Feature 026 amendment 2026-12-24 (FR-057, item #173): a git tag exists before its release. rustup 1.29.4 was proposed
// from github-tags with no published checksum, and failed the pin group's required sast check (PR #167).
const pairManager = (depName, datasourceTemplate) => ({ customType: 'regex', managerFilePatterns: ['/^scripts\\/sast-prepare\\.mjs$/'],
  matchStrings: ["X = '(?<currentValue>[\\d.]+)'"], depNameTemplate: depName, datasourceTemplate });
test('C8 fails a checksum-paired tool whose versions come from git tags, naming the tool and the source (FR-057)', () => {
  const v = run('C8', (c) => { c.config.packageRules.push(...c8Rules()); c.config.customManagers.push(pairManager('rust-lang/rustup', 'github-tags')); });
  assert.equal(v.length, 1, JSON.stringify(v));
  assert.match(v[0].detail, /rustup-init.*github-tags/);
});
test('C8 fails a checksum-paired tool whose versions come from crates.io (FR-057)', () => {
  const v = run('C8', (c) => { c.config.packageRules.push(...c8Rules()); c.config.customManagers.push(pairManager('cargo-audit', 'crate')); });
  assert.equal(v.length, 1, JSON.stringify(v));
  assert.match(v[0].detail, /cargo-audit.*crate/);
});
test('C8 passes checksum-paired tools whose versions come from published releases (FR-057)', () => {
  assert.deepEqual(run('C8', (c) => {
    c.config.packageRules.push(...c8Rules());
    c.config.customManagers.push(pairManager('rust-lang/rustup', 'custom.rustup-dist'), pairManager('cargo-audit', 'github-releases'));
  }), []);
});
test('C8 passes the real tree: the guarded and the refreshed tool sets are identical', () => {
  assert.deepEqual(rulesOf(checkRules({ ...loadTree(), only: ['C8'] }), 'C8'), []);
});

// ── C1, C7: automerge, holds and approvals ──────────────────────────────────────────────────────

// Feature 026 (T020, FR-005, FR-041): C1's premise changed. ADR-0007's two self-merging tracks (lock files, bare patch)
// are gone: the controller (scripts/dependency-automerge.mjs) is the only automatic merger, under
// .forgejo/dependency-automerge-policy.json. So ANY automerge in renovate.json now fails, and rebaseWhen
// behind-base-branch stays required, because the controller merges only up-to-date branches. Each old assertion is
// rewritten to the new premise below, not deleted.
test('C1 passes the feature-026 shape: no automerge anywhere, rebased when behind', () => assert.deepEqual(run('C1'), []));
test('C1 fails any automerge: true, lockFileMaintenance included, naming the policy file', () => {
  const cases = {
    'top level': (c) => { c.config.automerge = true; },
    'a lockstep group': (c) => { c.config.packageRules[3].automerge = true; },
    vulnerabilityAlerts: (c) => { c.config.vulnerabilityAlerts.automerge = true; },
    lockFileMaintenance: (c) => { c.config.lockFileMaintenance.automerge = true; },
    'the old bare patch rule': (c) => { c.config.packageRules.push({ matchUpdateTypes: ['patch'], automerge: true }); },
    'patch widened to minor': (c) => { c.config.packageRules.push({ matchUpdateTypes: ['patch', 'minor'], automerge: true }); },
    major: (c) => { c.config.packageRules.push({ matchUpdateTypes: ['major'], automerge: true }); },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const v = run('C1', mutate);
    assert.equal(v.length, 1, name);
    assert.match(v[0].detail, /\.forgejo\/dependency-automerge-policy\.json/, name);
  }
});
test('C1 fails an automerge rule whatever it narrows by (approval, package names)', () => {
  assert.equal(run('C1', (c) => { c.config.packageRules.push({ matchUpdateTypes: ['patch'], automerge: true, dependencyDashboardApproval: true }); }).length, 1);
  assert.equal(run('C1', (c) => { c.config.packageRules.push({ matchUpdateTypes: ['patch'], automerge: true, matchPackageNames: ['nx'] }); }).length, 1);
});
test('C1 passes automerge: false (an explicit no is still no)', () => {
  assert.deepEqual(run('C1', (c) => { c.config.lockFileMaintenance.automerge = false; }), []);
});
test('C1 fails rebaseWhen other than behind-base-branch, with or without automerge (the controller merges only up-to-date branches)', () => {
  const v = run('C1', (c) => { c.config.rebaseWhen = 'conflicted'; });
  assert.equal(v.length, 1);
  assert.match(v[0].detail, /rebaseWhen/);
});
test('C1 fails branch automerge and a disabled platform automerge', () => {
  assert.equal(run('C1', (c) => { c.config.automergeType = 'branch'; }).length, 1, 'branch automerge pushes to protected main');
  assert.equal(run('C1', (c) => { c.config.platformAutomerge = false; }).length, 1, 'platform automerge off');
});
test('C1 selftest carries the feature-026 break: automerge on lockFileMaintenance is caught', () => {
  const r = renovateConfigSelftest();
  assert.deepEqual(r.failures, []);
  assert.ok(r.proved.includes('C1:lockFileMaintenance.automerge'), r.proved.join(', '));
});
test('C7 passes the planned holds and approvals', () => assert.deepEqual(run('C7'), []));
test('C7 fails a hold missing Why:, item #N or Re-check:, naming its index and packages', () => {
  for (const drop of [/Why:[^.]*\./, /Tracked in item #62\./, /Re-check:.*/]) {
    const v = run('C7', (c) => { c.config.packageRules[13].description = c.config.packageRules[13].description.replace(drop, ''); });
    assert.equal(v.length, 1, String(drop));
    assert.match(v[0].detail, /packageRules\[13\].*actions\/upload-artifact/);
  }
});
test('C7 fails a hold with no match* key', () => assert.equal(run('C7', (c) => { delete c.config.packageRules[13].matchPackageNames; }).length, 1));
test('C7 fails an approval rule missing Re-check:', () => assert.equal(run('C7', (c) => { c.config.packageRules[12].description = 'Why: x'; }).length, 1));
test('C7 fails approval on a patch track outside spec kit', () => {
  assert.equal(run('C7', (c) => c.config.packageRules.push({ matchUpdateTypes: ['patch'], matchDepNames: ['x'], dependencyDashboardApproval: true, description: 'Why: x. Re-check: y.' })).length, 1);
});
test('C7 requires the majors-approval rule', () => assert.equal(run('C7', (c) => { c.config.packageRules.splice(12, 1); }).length, 1));
test('C7 fails a neverPackages package that no longer resolves to a dashboard approval (feature 026)', () => {
  const v = run('C7', (c) => { delete c.config.packageRules[8].dependencyDashboardApproval; delete c.config.packageRules[8].description; });
  assert.ok(v.some((x) => /github\/spec-kit.*neverPackages.*approval/.test(x.detail)), v.map((x) => x.detail).join('\n'));
});

// ── C12 (feature 026): renovate.json and the merging policy agree (contracts/renovate-config-rules.md) ───────────

test('C12 passes the planned groups against the policy', () => assert.deepEqual(run('C12'), []));
test('C12 fails a group with no eligible entry that is not never-eligible', () => {
  const v = run('C12', (c) => { c.config.packageRules.splice(9, 0, { matchPackageNames: ['foo'], groupName: 'foo group', prPriority: 2 }); });
  assert.equal(v.length, 1);
  assert.match(v[0].detail, /"foo group".*renovate\/foo-group/);
});
test('C12 counts a group whose packages are all in neverPackages as never-eligible (spec kit)', () => {
  const v = run('C12', (c) => { c.policy.neverPackages = []; });
  assert.equal(v.length, 1);
  assert.match(v[0].detail, /"spec kit"/);
});
test('C12 does not count a major-only group', () => {
  assert.deepEqual(run('C12', (c) => { c.config.packageRules.splice(9, 0, { matchUpdateTypes: ['major'], groupName: 'majors', prPriority: 0 }); }), []);
});
test('C12 fails lock-file maintenance that is disabled', () => {
  assert.ok(run('C12', (c) => { c.config.lockFileMaintenance.enabled = false; }).some((x) => /lockFileMaintenance/.test(x.detail)));
});
test('C12 fails an order entry whose group does not exist in renovate.json', () => {
  const v = run('C12', (c) => { c.config.packageRules.splice(7, 1); });
  assert.equal(v.length, 1);
  assert.match(v[0].detail, /order.*"uv".*renovate\/uv/);
});
test('C12 fails a pin that rewrites a never-automerge file when it resolves to an eligible group', () => {
  const ctx = good({ root: tree({ 'pnpm-lock.yaml': '', 'scripts/check-renovate-config.mjs': "RENOVATE_VERSION = '44.0.0'\n" }) });
  ctx.config.customManagers.push({ customType: 'regex', managerFilePatterns: ['/^scripts\\/check-renovate-config\\.mjs$/'],
    matchStrings: ["RENOVATE_VERSION = '(?<currentValue>[\\d.]+)'"], depNameTemplate: 'renovate', datasourceTemplate: 'npm' });
  assert.deepEqual(rulesOf(checkRules({ ...ctx, only: ['C12'] }), 'C12'), [], 'excluded from the pin group by !renovate');
  ctx.config.packageRules[2].matchDepNames = ctx.config.packageRules[2].matchDepNames.filter((n) => n !== '!renovate');
  const v = rulesOf(checkRules({ ...ctx, only: ['C12'] }), 'C12');
  assert.equal(v.length, 1);
  assert.match(v[0].detail, /renovate.*scripts\/check-renovate-config\.mjs.*"pin group"/);
});

// US4-AC5: holding back one member of a group is a C7-valid hold after the group rules; the rules still pass, and the
// held package resolves to the hold (last match wins), so the group's PR moves without it.
test('hold-one-member: a C7-valid hold on one group member passes C4, C7, C10 and C12, and wins for that member', () => {
  const ctx = good();
  ctx.config.packageRules.push(
    { matchPackageNames: ['lodash'], enabled: false, description: 'Why: breaks the build. Tracked in item #5. Re-check: lodash 5.' },
    { matchManagers: ['github-actions'], matchPackageNames: ['actions/cache'], enabled: false, description: 'Why: v5 cache format. Tracked in item #6. Re-check: Forgejo 15.' },
  );
  assert.deepEqual(checkRules({ ...ctx, only: ['C4', 'C7', 'C10', 'C12'] }), []);
  const lodash = resolveDep(ctx.config, { depName: 'lodash', manager: 'npm', datasource: 'npm', updateType: 'minor' });
  assert.equal(lodash.enabled, false);
  assert.equal(resolveDep(ctx.config, { depName: 'chalk', manager: 'npm', datasource: 'npm', updateType: 'minor' }).groupName, 'patch and minor');
  assert.equal(resolveDep(ctx.config, { depName: 'actions/cache', manager: 'github-actions', datasource: 'github-tags', updateType: 'digest' }).enabled, false);
});

test('resolveDep: last match wins, negations exclude, and "*" matches scoped names', () => {
  const cfg = goodConfig();
  assert.equal(resolveDep(cfg, { depName: 'node', manager: 'dockerfile', datasource: 'docker', updateType: 'minor' }).groupName, 'node toolchain');
  assert.equal(resolveDep(cfg, { depName: 'node', manager: 'dockerfile', datasource: 'docker', updateType: 'digest' }).groupName, 'pin group');
  assert.equal(resolveDep(cfg, { depName: '@nx/js', manager: 'npm', datasource: 'npm', updateType: 'patch' }).groupName, 'nx');
  assert.equal(resolveDep(cfg, { depName: '@types/node', manager: 'npm', datasource: 'npm', updateType: 'patch' }).groupName, 'patch and minor');
  assert.equal(resolveDep(cfg, { depName: 'actions/checkout', manager: 'github-actions', datasource: 'github-tags', updateType: 'major' }).dependencyDashboardApproval, true);
});

test('the real renovate.json passes C4, C10 and C12 against the real policy', () => {
  assert.deepEqual(checkRules({ ...loadTree(), only: ['C4', 'C10', 'C12'] }), []);
});

test('selftest proves each feature-026 break of C4, C7, C10 and C12', () => {
  const r = renovateConfigSelftest();
  assert.deepEqual(r.failures, []);
  for (const name of ['C4:routineCap', 'C4:order', 'C4:lock-lowest', 'C4:group-before-hold', 'C7:neverPackages-approval',
    'C10:pin-takes-lockstep', 'C10:digest-in-pin-group', 'C12:lockFileMaintenance', 'C12:order-group', 'C12:never-automerge-file']) {
    assert.ok(r.proved.includes(name), `${name} not proved: ${r.proved.join(', ')}`);
  }
});

// ── C11: no wiki page cites a bot-rewritten file ────────────────────────────────────────────────

test('C11 fails a wiki page whose resource is a bot-rewritten file, naming the page', () => {
  for (const resource of ['package.json', '.forgejo/workflows/w.yml', 'scripts/tool.mjs']) {
    const ctx = c6ctx();
    writeFileSync(join(ctx.root, 'page.md'), '');
    mkdirSync(join(ctx.root, 'openwiki/runbooks'), { recursive: true });
    writeFileSync(join(ctx.root, 'openwiki/runbooks/x.md'), `---\ntitle: x\nresource: ${resource}\n---\n`);
    const v = rulesOf(checkRules({ ...ctx, only: ['C11'] }), 'C11');
    assert.equal(v.length, 1, resource);
    assert.equal(v[0].file, 'openwiki/runbooks/x.md');
  }
});
test('C11 passes a page citing a runbook', () => {
  const ctx = c6ctx();
  mkdirSync(join(ctx.root, 'openwiki'), { recursive: true });
  writeFileSync(join(ctx.root, 'openwiki/x.md'), '---\nresource: docs/runbooks/ci.md\n---\n');
  assert.deepEqual(rulesOf(checkRules({ ...ctx, only: ['C11'] }), 'C11'), []);
});

// ── C9: the dashboard ───────────────────────────────────────────────────────────────────────────

test('C9 passes the planned dashboard', () => assert.deepEqual(run('C9'), []));
test('C9 fails a dashboard that is disabled or absent', () => {
  assert.equal(run('C9', (c) => { c.config.dependencyDashboard.enabled = false; }).length, 1);
  assert.equal(run('C9', (c) => { delete c.config.dependencyDashboard; }).length, 1);
});
test('C9 fails a dashboard label other than status/bot-managed', () => assert.equal(run('C9', (c) => { c.config.dependencyDashboard.labels = ['renovate']; }).length, 1));
test('C9 fails the legacy dependencyDashboard: true + dependencyDashboardLabels shape (renovate@44 --strict refuses it as a migration)', () => {
  const v = run('C9', (c) => { c.config.dependencyDashboard = true; c.config.dependencyDashboardLabels = ['status/bot-managed']; });
  assert.ok(v.some((x) => /migration|object/.test(x.detail)));
});

// ── selftest ────────────────────────────────────────────────────────────────────────────────────

test('selftest: every rule can fail, and the selftest passes', () => {
  const r = renovateConfigSelftest();
  assert.deepEqual(r.failures, []);
  for (const id of ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11', 'C12']) assert.ok(r.proved.includes(id), id);
});

test.after(() => { /* temp trees are left to the OS temp cleaner, as in the other suites */ });
void rmSync;

// ── the workflow's preflight and dispatch-mode steps (tokens from the environment, never argv) ──

import { preflightToken, publishMode } from '../check-renovate-config.mjs';
const FENV = { GITHUB_SERVER_URL: 'https://forge.example', GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: 'c'.repeat(40), GITHUB_TOKEN: 'run-token' };

test('preflight: an empty RENOVATE_TOKEN fails, naming the secret', async () => {
  const r = await preflightToken({ env: { ...FENV, RENOVATE_TOKEN: '' }, fetch: async () => { throw new Error('must not call'); } });
  assert.equal(r.ok, false);
  assert.match(r.line, /RENOVATE_TOKEN is empty/);
});
test('preflight: GET /api/v1/user refused fails with the status, and never prints the token', async () => {
  const calls = [];
  const r = await preflightToken({ env: { ...FENV, RENOVATE_TOKEN: 'sekrit-123' }, fetch: async (url, init) => { calls.push({ url, init }); return { ok: false, status: 401 }; } });
  assert.equal(r.ok, false);
  assert.match(r.line, /401/);
  assert.doesNotMatch(r.line, /sekrit-123/);
  assert.equal(calls[0].url, 'https://forge.example/api/v1/user');
  assert.equal(calls[0].init.headers.Authorization, 'token sekrit-123');
});
// Feature 026 (US3-AC6): an accepted token must also belong to the dependency bot account the policy names, or
// the bot's PRs would be opened by an account the controller does not trust (or, worse, by the merging account).
const userAnswer = (login) => async () => ({ ok: true, status: 200, json: async () => ({ login }) });
const POLICY_026 = { accounts: { dependencyBot: 'dep-bot', securityHeal: 'dep-bot', automerge: 'merger', ciDigest: 'digest' } };

test('preflight: an accepted token that belongs to the dependency bot account passes', async () => {
  const r = await preflightToken({ env: { ...FENV, RENOVATE_TOKEN: 't' }, fetch: userAnswer('dep-bot'), policy: POLICY_026 });
  assert.equal(r.ok, true);
  assert.match(r.line, /dep-bot/);
});
test('preflight: an accepted token that belongs to another account fails, naming both', async () => {
  const r = await preflightToken({ env: { ...FENV, RENOVATE_TOKEN: 't' }, fetch: userAnswer('merger'), policy: POLICY_026 });
  assert.equal(r.ok, false);
  assert.equal(r.line, '✗ RENOVATE_TOKEN belongs to merger, not the dependency bot account dep-bot');
});
test('preflight: an accepted token whose answer names no login fails, never passes by default', async () => {
  const r = await preflightToken({ env: { ...FENV, RENOVATE_TOKEN: 't' }, fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }), policy: POLICY_026 });
  assert.equal(r.ok, false);
  assert.match(r.line, /not the dependency bot account dep-bot/);
});
test('preflight: an unreadable policy fails, naming the file, never passes', async () => {
  const policy = { get accounts() { throw new Error('boom'); } };
  const r = await preflightToken({ env: { ...FENV, RENOVATE_TOKEN: 't' }, fetch: userAnswer('dep-bot'), policy });
  assert.equal(r.ok, false);
  assert.match(r.line, /dependency-automerge-policy\.json: boom/);
});
test('preflight: with no policy given, the expected account is read from .forgejo/dependency-automerge-policy.json', async () => {
  const { loadPolicy } = await import('../lib/automerge-policy.mjs');
  const expected = loadPolicy().accounts.dependencyBot;
  const r = await preflightToken({ env: { ...FENV, RENOVATE_TOKEN: 't' }, fetch: userAnswer(expected) });
  assert.equal(r.ok, true);
});
test('publishMode: posts renovate/mode as DRY RUN or LIVE, with the run token', async () => {
  for (const [dry, want] of [['full', /DRY RUN/], ['', /LIVE/]]) {
    const calls = [];
    await publishMode({ env: { ...FENV, RENOVATE_DRY_RUN: dry }, fetch: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 201 }; }, log: () => {} });
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.context, 'renovate/mode');
    assert.match(body.description, want);
    assert.equal(calls[0].init.headers.Authorization, 'token run-token');
  }
});

// ── feature 012: the lock-file and health-report suffixes on the verdict line ────────────────────

const doneRec = { level: 30, msg: 'Repository finished', repository: 'jumbleknot/BELAY', result: 'done' };
const infoRec = (result) => ({ level: 20, msg: 'branches info extended', branchesInformation: [
  { branchName: 'renovate/semgrep-1.x', result: 'pr-created' }, { branchName: 'renovate/lock-file-maintenance', result }] });

test('lock file suffix: the lock-file-maintenance branch result is appended', () => {
  assert.match(judgeRun([infoRec('no-work'), doneRec]).line, /; lock file: no-work$/);
});
test('lock file suffix: no branches record, or no lock-file entry, is "absent"', () => {
  assert.match(judgeRun([doneRec]).line, /; lock file: absent$/);
  assert.match(judgeRun([{ level: 20, msg: 'branches info extended', branchesInformation: [] }, doneRec]).line, /; lock file: absent$/);
});
test('health report suffix: a fresh report is appended and passes', () => {
  const v = judgeRun([infoRec('no-work'), doneRec], { health: 'fresh 2d' });
  assert.equal(v.ok, true);
  assert.match(v.line, /; lock file: no-work; health report: fresh 2d$/);
});
test('health report suffix: stale, missing or unknown fails the verdict, naming it', () => {
  for (const h of ['stale 9d', 'missing', 'unknown']) {
    const v = judgeRun([doneRec], { health: h });
    assert.equal(v.ok, false, h);
    assert.match(v.line, new RegExp(`health report: ${h}`));
  }
});
test('health report suffix: no-report-yet passes', () => assert.equal(judgeRun([doneRec], { health: 'no-report-yet' }).ok, true));

// PR #149, run 9958: Renovate's own validator (the sast job's `renovate-config-validator --strict`) refuses a
// match*Names list that mixes "*" or "**" with other patterns ("* matches all patterns"). Nothing local ran that
// validator, so a rule written as ["*", "!node", …] passed scripts:lint and failed CI. A list of only negations already
// means "everything except" (namesMatch, Renovate's semantics), so "*" is needed only alone.
test('the real renovate.json never mixes "*" or "**" with other patterns in a match*Names list', () => {
  const config = JSON.parse(readFileSync(new URL('../../renovate.json', import.meta.url), 'utf8'));
  const mixed = [];
  (config.packageRules ?? []).forEach((r, i) => {
    for (const [k, v] of Object.entries(r)) {
      if (/^match\w*Names$/.test(k) && Array.isArray(v) && v.length > 1 && v.some((p) => p === '*' || p === '**')) mixed.push(`packageRules[${i}].${k}`);
    }
  });
  assert.deepEqual(mixed, []);
});

// ── C13 (feature 026, Story 11): every base image pinned by digest is served from the digest record ─────────────
const C13 = (mutate = () => {}) => {
  const root = tree({ '.devcontainer/x.Dockerfile': `# renovate-matured: 20261219173941\nFROM node:26-bookworm@sha256:${SHA64}\n` });
  const real = loadTree();
  const ctx = { config: structuredClone(real.config), workflow: structuredClone(real.workflow), root, exclusions: [] };
  ctx.config.customManagers.find((m) => m.datasourceTemplate === 'custom.digest-record')?.managerFilePatterns.push('/^\\.devcontainer\\/x\\.Dockerfile$/');
  ctx.put = (f, t) => writeFileSync(join(root, f), t);
  ctx.step = (re) => ctx.workflow.jobs.renovate.steps.find((x) => re.test(x.run ?? ''));
  mutate(ctx);
  try { return checkRules({ ...ctx, only: ['C13'] }).map((x) => `${x.file} ${x.detail}`); } finally { rmSync(root, { recursive: true, force: true }); }
};
const RUN = /ci-log-step\.sh renovate npx/;
const REC = /digest-recorder\.mjs/;
const customRule = (c) => c.config.packageRules.find((r) => (r.postUpgradeTasks?.commands ?? []).includes('node scripts/discharge-allowlist.mjs'));

test('C13 passes a stamped pin the record serves, and the real tree', () => {
  assert.deepEqual(C13(), []);
  assert.deepEqual(checkRules({ ...loadTree(), only: ['C13'] }), []);
});
test('C13 is silent when nothing is pinned by tag and digest', () => {
  assert.deepEqual(C13((c) => { c.put('.devcontainer/x.Dockerfile', 'FROM node:26\n'); c.config.packageRules = []; }), []);
});
for (const [name, mutate, want] of [
  ['an unstamped pin', (c) => c.put('.devcontainer/x.Dockerfile', `FROM node:26-bookworm@sha256:${SHA64}\n`), /x\.Dockerfile:1 .*renovate-matured/],
  ['a stamped pin no manager reads', (c) => { c.config.customManagers = c.config.customManagers.filter((m) => m.datasourceTemplate !== 'custom.digest-record'); }, /custom\.digest-record/],
  ['a pin whose built-in digest update is still on', (c) => { c.config.packageRules = c.config.packageRules.filter((r) => r.enabled !== false || !(r.matchManagers ?? []).includes('dockerfile')); }, /two updates/],
  ['a disabled digest update that also stops tag updates', (c) => { delete c.config.packageRules.find((r) => r.enabled === false && (r.matchManagers ?? []).includes('dockerfile')).matchUpdateTypes; }, /tag updates/],
  ['a record update outside the pin group', (c) => { c.config.packageRules.push({ matchDatasources: ['custom.digest-record'], groupName: 'other', prPriority: 1 }); }, /pin group/],
  ['a record update that does not wait out the cooling-off', (c) => { c.config.packageRules.push({ matchDatasources: ['custom.digest-record'], minimumReleaseAge: '0 days' }); }, /cooling-off/],
  ['a discharge that skips record updates', (c) => { customRule(c).matchDatasources = ['docker']; }, /discharge-allowlist/],
  ['a digest pin outside a Dockerfile', (c) => c.put('compose.yaml', `    image: redis:8@sha256:${SHA64}\n`), /compose\.yaml:1 /],
  ['allowInternal in renovate.json, which only the global config may set', (c) => { c.config.hostRules = [{ matchHost: 'x', allowInternal: true }]; }, /allowInternal/],
  ['no recorder step', (c) => { c.workflow.jobs.renovate.steps = c.workflow.jobs.renovate.steps.filter((x) => !REC.test(x.run ?? '')); }, /digest-recorder/],
  ['a recorder that can stop the bot', (c) => { delete c.step(REC)['continue-on-error']; }, /continue-on-error/],
  ['a recorder after Renovate', (c) => { const st = c.workflow.jobs.renovate.steps; st.push(st.splice(st.indexOf(c.step(REC)), 1)[0]); }, /before/],
  ['a run that reads the branch instead of the commit the recorder verified', (c) => { const e = c.step(RUN).env; e.RENOVATE_CUSTOM_DATASOURCES = e.RENOVATE_CUSTOM_DATASOURCES.replace(/\$\{\{ steps\.[^}]*\}\}/, 'renovate-digest-record'); }, /verified/],
  ['a run with no record datasource', (c) => { delete c.step(RUN).env.RENOVATE_CUSTOM_DATASOURCES; }, /RENOVATE_CUSTOM_DATASOURCES/],
  ['a run with no host rule for the record', (c) => { delete c.step(RUN).env.RENOVATE_HOST_RULES; }, /RENOVATE_HOST_RULES/],
]) test(`C13 fails ${name}`, () => { const v = C13(mutate); assert.match(v.join('\n'), want); });
test('C13 accepts an excluded pin', () => {
  assert.deepEqual(C13((c) => { c.put('compose.yaml', `    image: redis:8@sha256:${SHA64}\n`); c.exclusions = [{ file: 'compose.yaml', match: 'redis:8@', reason: 'a registry the recorder cannot read', addedBy: 't' }]; }), []);
});
test('the record manager rewrites exactly what it reads: the stamp and digest it writes are read back', () => {
  const m = loadTree().config.customManagers.find((x) => x.datasourceTemplate === 'custom.digest-record');
  const text = readFileSync(resolve(dirname(CLI), '..', '.devcontainer/toolchain.Dockerfile'), 'utf8');
  const g = new RegExp(m.matchStrings[0]).exec(text).groups;
  const next = text.replace(g.currentValue, '20270101000000').replace(g.currentDigest, `sha256:${SHA64}`);
  const back = new RegExp(m.matchStrings[0]).exec(next).groups;
  assert.deepEqual([back.depName, back.currentValue, back.currentDigest], ['node:26-bookworm', '20270101000000', `sha256:${SHA64}`]);
});
