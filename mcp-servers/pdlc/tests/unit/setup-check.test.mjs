// check_setup (data-model.md Setup check result; research R7; US4-AC1 to US4-AC4, FR-028). It reports;
// it never creates anything, and ok:false is a normal result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSetupCheck, FORM_PATH, FIX_HINT } from '../../src/setup-check.mjs';
import { createForgeClient } from '../../src/forge-client.mjs';
import { createRepoAllowlist } from '../../src/repo-allowlist.mjs';
import { fakeForge } from './helpers/fake-forge.mjs';
import { connect } from './helpers/mcp-client.mjs';
import { config } from './helpers/fixtures.mjs';

const MASTER = readFileSync(new URL('../../contract/proposal.yaml', import.meta.url), 'utf8');
const MASTER_LABELS = JSON.parse(readFileSync(new URL('../../contract/proposal-labels.json', import.meta.url), 'utf8'));
const REQUIRED = MASTER_LABELS.map((l) => l.name).filter((n) => n !== 'status/bot-managed');

// Feature 022: the contract files an adopter copies. The rig seeds in-step copies (BELAY's own) unless copies: false.
const LIST = JSON.parse(readFileSync(new URL('../../contract/library-files.json', import.meta.url), 'utf8'));
const PATHS = LIST.files.map((f) => f.path);
const BELAY_COPY = (path) => readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');
const IN_STEP = { in_step: PATHS, missing: [], out_of_step: [], unchecked: [] };

function rig({ labels, form, inEffect = true, branch = 'main', copies = true }) {
  const forge = fakeForge({ labels });
  forge.state.repos[0].default_branch = branch;
  if (copies) for (const p of PATHS) forge.state.files[`belay:${p}`] = BELAY_COPY(p);
  if (form !== undefined) forge.state.files[`belay:${FORM_PATH}`] = form;
  // Measured 2026-11-25: issue_templates answers file_name as the FULL path in the repository.
  if (inEffect) forge.state.templates.belay = [{ name: 'Backlog item', file_name: '.forgejo/issue_template/backlog-item.yaml' }, { name: 'Proposal', file_name: '.forgejo/issue_template/proposal.yaml' }];
  else forge.state.templates.belay = [{ name: 'Backlog item', file_name: '.forgejo/issue_template/backlog-item.yaml' }];
  const client = createForgeClient({ config, fetch: forge.fetch });
  const allowlist = createRepoAllowlist({ forge: client, config, existsSync: () => false });
  return { forge, allowlist, check: createSetupCheck({ forge: client, allowlist, config }) };
}

test('nothing set up: every required label is missing, the form is missing, ok false, and nothing is created', async () => {
  const r = rig({ labels: ['type/bug'], form: undefined, inEffect: false, copies: false });
  const res = await r.check.check({ repo: 'belay' });
  const { warnings, ...rest } = res;
  assert.deepEqual(rest, { repo: 'BELAY', ok: false, default_branch: 'main', missing_labels: REQUIRED, form: 'missing', fix_hint: FIX_HINT, default_branch_protected: 'unknown',
    contract_files: { in_step: [], missing: PATHS, out_of_step: [], unchecked: [] } });
  assert.deepEqual(warnings.map((w) => w.code), ['contract_files_out_of_step']);
  assert.deepEqual(r.forge.writes(), []);
});

test('the raw form is read from the default branch, which need not be main', async () => {
  const r = rig({ labels: REQUIRED, form: MASTER, branch: 'trunk' });
  const res = await r.check.check({ repo: 'BELAY' });
  assert.equal(res.default_branch, 'trunk');
  const raw = r.forge.calls.find((c) => c.path.includes('/raw/'));
  assert.equal(raw.query.ref, 'trunk');
});

test('labels only: missing_labels empty, form missing', async () => {
  const r = rig({ labels: REQUIRED, form: undefined, inEffect: false });
  const res = await r.check.check({ repo: 'BELAY' });
  assert.deepEqual(res.missing_labels, []);
  assert.equal(res.form, 'missing');
  assert.equal(res.ok, false);
});

test('status/bot-managed is not required', async () => {
  const r = rig({ labels: REQUIRED, form: MASTER });
  assert.equal((await r.check.check({ repo: 'BELAY' })).ok, true);
});

test('a form file present but not parsed by the forge is not_in_effect', async () => {
  const r = rig({ labels: REQUIRED, form: MASTER, inEffect: false });
  const res = await r.check.check({ repo: 'BELAY' });
  assert.equal(res.form, 'not_in_effect');
  assert.equal(res.ok, false);
});

test('bytes that differ from the master are out_of_step; CRLF-only differences are ok', async () => {
  const drifted = rig({ labels: REQUIRED, form: MASTER.replace('Proposed feature name', 'Feature name') });
  assert.equal((await drifted.check.check({ repo: 'BELAY' })).form, 'out_of_step');
  const crlf = rig({ labels: REQUIRED, form: MASTER.replace(/\n/g, '\r\n') });
  assert.equal((await crlf.check.check({ repo: 'BELAY' })).form, 'ok');
});

test('all set up: ok true, fix_hint null', async () => {
  const r = rig({ labels: [...REQUIRED, 'type/bug'], form: MASTER });
  assert.deepEqual(await r.check.check({ repo: 'BELAY' }), { repo: 'BELAY', ok: true, default_branch: 'main', missing_labels: [], form: 'ok', fix_hint: null, default_branch_protected: 'unknown', warnings: [], contract_files: IN_STEP });
});

test('over the protocol, ok:false is a normal result, not isError', async () => {
  const r = rig({ labels: ['type/bug'], form: undefined, inEffect: false });
  const c = await connect({ allowlist: r.allowlist, setupCheck: r.check });
  try {
    const res = await c.call('check_setup', { repo: 'BELAY' });
    assert.notEqual(res.isError, true, JSON.stringify(res.payload));
    assert.equal(res.payload.ok, false);
    assert.deepEqual(res.structuredContent, res.payload);
  } finally { await c.close(); }
});

test('an unknown repository is refused before any label or file request', async () => {
  const r = rig({ labels: REQUIRED, form: MASTER });
  await assert.rejects(r.check.check({ repo: 'nope' }), (e) => e.code === 'unknown_repo');
  assert.ok(r.forge.calls.every((c) => c.path === '/repos/search'));
});

test('a proposal form elsewhere (another folder\'s proposal.yaml) does not count as in effect', async () => {
  const r = rig({ labels: REQUIRED, form: MASTER, inEffect: false });
  r.forge.state.templates.belay.push({ name: 'Proposal', file_name: '.gitea/issue_template/proposal.yaml' });
  assert.equal((await r.check.check({ repo: 'BELAY' })).form, 'not_in_effect');
});

// Feature 016 (R6, R16; measured T005): the four stage labels are required, and a report-only default_branch_protected.
test('016: a repository with the 014 labels but not the stage labels reports each stage label missing', async () => {
  const r = rig({ labels: REQUIRED.filter((n) => !n.startsWith('status/') || ['status/proposal-draft', 'status/needs-spec'].includes(n)), form: MASTER });
  const res = await r.check.check({ repo: 'BELAY' });
  assert.equal(res.ok, false);
  for (const n of ['status/spec-in-progress', 'status/ready-to-plan', 'status/in-engineering', 'status/merged']) {
    assert.ok(res.missing_labels.includes(n), `expected missing_labels to include ${n}`);
  }
});
test('016: default_branch_protected is true or false from the forge\'s branch protections, and unknown when it cannot read them; it never changes ok', async () => {
  for (const [answer, want] of [[{ status: 200, body: [{ branch_name: 'main', rule_name: 'main' }] }, true], [{ status: 200, body: [{ branch_name: 'other' }] }, false],
    [{ status: 403, body: {} }, 'unknown'], [{ status: 404, body: {} }, 'unknown']]) {
    const r = rig({ labels: REQUIRED, form: MASTER });
    r.forge.state.protections = answer;
    const res = await r.check.check({ repo: 'BELAY' });
    assert.equal(res.default_branch_protected, want, JSON.stringify(answer));
    assert.equal(res.ok, true, 'report-only');
  }
});

// Feature 020 (research R4; #116 items 1, 2, 5): report-only warnings about a repository that will mis-plan or
// mis-number a spec. They never change ok.
const GIT_CONFIG = '.specify/extensions/git/git-config.yml';
const codes = (res) => res.warnings.map((w) => w.code);

test('020 US3-AC1: a .specify/feature.json on the default branch warns feature_json_tracked; ok unchanged', async () => {
  const r = rig({ labels: REQUIRED, form: MASTER });
  r.forge.state.files['belay:.specify/feature.json'] = '{"feature_directory":"specs/107-x"}';
  const res = await r.check.check({ repo: 'BELAY' });
  assert.deepEqual(codes(res), ['feature_json_tracked']);
  assert.match(res.warnings[0].message, /\.specify\/feature\.json is committed/);
  assert.match(res.warnings[0].message, /git rm --cached \.specify\/feature\.json/);
  assert.equal(res.ok, true);
});

test('020 US3-AC2: a slashed branch with a numbered last segment and no branch scope warns, naming it; ok unchanged', async () => {
  for (const config of [undefined, 'branch_numbering: sequential\nbranch_template: ""\nbranch_prefix: ""\n']) {
    const r = rig({ labels: REQUIRED, form: MASTER });
    if (config !== undefined) r.forge.state.files[`belay:${GIT_CONFIG}`] = config;
    r.forge.state.branches = ['main', '108-proposal-intake', 'chore/1129-security-cadence', 'renovate/node-22.x', 'docs/notes'];
    const res = await r.check.check({ repo: 'BELAY' });
    assert.deepEqual(codes(res), ['numbered_branches_unscoped'], String(config));
    assert.match(res.warnings[0].message, /1 branch .*chore\/1129-security-cadence/);
    assert.doesNotMatch(res.warnings[0].message, /108-proposal-intake|renovate|docs\/notes/);
    assert.equal(res.ok, true);
  }
});

test('020 US3-AC3: a configured branch_prefix or branch_template silences the numbering warning', async () => {
  for (const config of ['branch_prefix: "features"\n', "branch_template: '{author}/{number}-{slug}'\n"]) {
    const r = rig({ labels: REQUIRED, form: MASTER });
    r.forge.state.files[`belay:${GIT_CONFIG}`] = config;
    r.forge.state.branches = ['chore/1129-security-cadence'];
    assert.deepEqual(codes(await r.check.check({ repo: 'BELAY' })), [], config);
  }
});

// Feature 023 (backlog item #124, item 3): a repository that patched Spec Kit's branch script declares it.
test('023 US4-AC1: pdlc_numbering_patched: true silences the numbering warning, and the branches are not listed', async () => {
  for (const config of ['branch_numbering: sequential\npdlc_numbering_patched: true\n', "pdlc_numbering_patched: 'true'   # MCM feature 108\n"]) {
    const r = rig({ labels: REQUIRED, form: MASTER });
    r.forge.state.files[`belay:${GIT_CONFIG}`] = config;
    r.forge.state.branches = ['chore/1129-security-cadence'];
    assert.deepEqual(codes(await r.check.check({ repo: 'BELAY' })), [], config);
  }
});

test('023 US4-AC2: the declaration set to false, or absent, still warns, and the warning names the declaration', async () => {
  for (const config of ['pdlc_numbering_patched: false\n', 'pdlc_numbering_patched:\n', 'branch_numbering: sequential\n']) {
    const r = rig({ labels: REQUIRED, form: MASTER });
    r.forge.state.files[`belay:${GIT_CONFIG}`] = config;
    r.forge.state.branches = ['chore/1129-security-cadence'];
    const res = await r.check.check({ repo: 'BELAY' });
    assert.deepEqual(codes(res), ['numbered_branches_unscoped'], config);
    assert.match(res.warnings[0].message, /pdlc_numbering_patched: true/);
  }
});

test('020 US3-AC4: branches that cannot be listed are reported as not checked, never as clean', async () => {
  const r = rig({ labels: REQUIRED, form: MASTER });
  r.forge.state.branchesAnswer = { status: 403, body: { message: 'token lacks read:repository' } };
  const res = await r.check.check({ repo: 'BELAY' });
  assert.deepEqual(codes(res), ['branches_unchecked']);
  assert.equal(res.ok, true);
});

test('020: a clean repository has no warnings, and nothing is written', async () => {
  const r = rig({ labels: REQUIRED, form: MASTER });
  r.forge.state.branches = ['main', '019-clean-spec-first-look'];
  const res = await r.check.check({ repo: 'BELAY' });
  assert.deepEqual(res.warnings, []);
  assert.deepEqual(r.forge.writes(), []);
});

// Feature 022 (contracts/check-setup-contract-files.md): the copied contract files, compared with contract/library-files.json.
test('022 US1-AC1: every copy in step: all listed in in_step, no warning', async () => {
  const res = await rig({ labels: REQUIRED, form: MASTER }).check.check({ repo: 'BELAY' });
  assert.deepEqual(res.contract_files, IN_STEP);
  assert.deepEqual(res.warnings, []);
});

test('022 US1-AC2: a changed copy and a missing copy are named, with one warning; ok unchanged', async () => {
  const r = rig({ labels: REQUIRED, form: MASTER });
  r.forge.state.files['belay:scripts/lib/stage-trailer.mjs'] += '\n// local edit\n';
  delete r.forge.state.files['belay:scripts/lib/proposal-stage.mjs'];
  const res = await r.check.check({ repo: 'BELAY' });
  assert.deepEqual(res.contract_files.out_of_step, ['scripts/lib/stage-trailer.mjs']);
  assert.deepEqual(res.contract_files.missing, ['scripts/lib/proposal-stage.mjs']);
  assert.equal(res.contract_files.in_step.length, PATHS.length - 2);
  assert.deepEqual(res.warnings.map((w) => w.code), ['contract_files_out_of_step']);
  assert.match(res.warnings[0].message, /scripts\/lib\/stage-trailer\.mjs/);
  assert.match(res.warnings[0].message, /scripts\/lib\/proposal-stage\.mjs/);
  assert.match(res.warnings[0].message, /copy BELAY's current file/i);
  assert.equal(res.ok, true);
});

test('022 US1-AC3: a copy that differs only in line endings is in step', async () => {
  const r = rig({ labels: REQUIRED, form: MASTER });
  r.forge.state.files['belay:scripts/lib/proposal-marker.mjs'] = BELAY_COPY('scripts/lib/proposal-marker.mjs').replace(/\n/g, '\r\n');
  const res = await r.check.check({ repo: 'BELAY' });
  assert.deepEqual(res.contract_files, IN_STEP);
});

test('022: a copy whose read is refused is unchecked, never in step', async () => {
  const r = rig({ labels: REQUIRED, form: MASTER });
  r.forge.state.refuseRaw = 'scripts/lib/spec-for-branch.mjs';
  const res = await r.check.check({ repo: 'BELAY' });
  assert.deepEqual(res.contract_files.unchecked, ['scripts/lib/spec-for-branch.mjs']);
  assert.deepEqual(res.warnings.map((w) => w.code), ['contract_files_out_of_step']);
});
