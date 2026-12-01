// Guards on pdlc-release.yml (backlog item #105): its trigger, its version check and its two asset names, and the CI
// rules every job follows (docs/runbooks/ci.md): BELAY's runner, every step wrapped for the failure digest, a bounded
// timeout, tokens through env only, not a required check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { MANIFEST, assetNames, parseArgs, tagFor } from '../pdlc-release.mjs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const WF = parse(read('.forgejo/workflows/pdlc-release.yml'));
const wf = () => WF;
const job = () => wf().jobs['pdlc-release'];
const step = (re) => job().steps.find((s) => re.test(s.run ?? ''));

test('trigger: a push to main, or a dispatch that acts only on main; one queue, never cancelled', () => {
  const w = wf();
  assert.deepEqual(Object.keys(w.on).sort(), ['push', 'workflow_dispatch']);
  assert.deepEqual(w.on.push.branches, ['main']);
  assert.equal(w.on.push.paths, undefined, 'no path filter: the version check decides, so a filter cannot hide a bump');
  assert.equal(w.on.workflow_dispatch.inputs.sha.required, false);
  assert.equal(job().if, "github.ref == 'refs/heads/main'");
  assert.equal(w.concurrency.group, 'pdlc-release');
  assert.notEqual(w.concurrency['cancel-in-progress'], true);
  assert.deepEqual(Object.keys(w.jobs), ['pdlc-release']);
});

test('the version check: plan compares the push\'s `before` with this commit, and gates every later step', () => {
  const checkout = job().steps[0];
  assert.equal(checkout.with['fetch-depth'], 0, 'the push\'s `before` must be in the clone');
  const plan = step(/pdlc-release\.mjs plan/);
  assert.equal(plan.id, 'plan');
  assert.equal(job().steps.indexOf(plan), 2, 'right after checkout and Node: nothing is installed for a push that releases nothing');
  assert.equal(plan.env.RELEASE_BEFORE, '${{ github.event.before }}');
  assert.equal(plan.env.RELEASE_EVENT, '${{ github.event_name }}');
  const later = job().steps.slice(3, -1);
  assert.ok(later.length >= 3);
  for (const s of later) assert.equal(s.if, "steps.plan.outputs.release == 'true'", s.name);
  // The arguments the step passes parse, with and without `before` (a dispatch has none).
  const args = (before) => plan.run.split('pdlc-release.mjs')[1].replace(/\$\{RELEASE_BEFORE:\+([^}]+)\}/, before ? '$1' : '')
    .replace(/"\$RELEASE_SHA"/, 'a'.repeat(40)).replace(/"\$RELEASE_BEFORE"/, 'b'.repeat(40)).replace(/"\$RELEASE_EVENT"/, 'push')
    .trim().split(/\s+/);
  assert.deepEqual(parseArgs(args(true)), { command: 'plan', sha: 'a'.repeat(40), before: 'b'.repeat(40), event: 'push', dir: 'target/pdlc' });
  assert.equal(parseArgs(args(false)).before, '');
  assert.equal(MANIFEST, 'mcp-servers/pdlc/manifest.json');
});

test('the two assets: built by pdlc:pack from this commit, then published from target/pdlc', () => {
  const pack = step(/pdlc:pack/);
  const publish = step(/pdlc-release\.mjs publish/);
  assert.ok(job().steps.indexOf(pack) < job().steps.indexOf(publish));
  assert.match(publish.run, /--dir target\/pdlc$/);
  assert.equal(job().steps[0].with.ref, '${{ inputs.sha || github.sha }}');
  assert.equal(publish.env.RELEASE_SHA, '${{ inputs.sha || github.sha }}');
  assert.deepEqual(assetNames('0.2.6'), ['pdlc-0.2.6.mcpb', 'proposal-intake-0.2.6.zip']);
  assert.equal(tagFor('0.2.6'), 'pdlc-v0.2.6');
  // The names pdlc:pack writes are the names published.
  const pack_ = read('mcp-servers/pdlc/scripts/pack.mjs');
  assert.match(pack_, /`pdlc-\$\{version\}\.mcpb`/);
  assert.match(pack_, /`proposal-intake-\$\{version\}\.zip`/);
  assert.match(pack_, /join\(workspace, 'target', 'pdlc'\)/);
});

test('#126: prune runs right after publish, with the same gate, commit and tokens, and never fails the job', () => {
  const publish = step(/pdlc-release\.mjs publish/);
  const prune = step(/pdlc-release\.mjs prune/);
  assert.ok(prune, 'a prune step exists');
  assert.equal(job().steps.indexOf(prune), job().steps.indexOf(publish) + 1);
  assert.equal(prune.if, "steps.plan.outputs.release == 'true'");
  assert.equal(prune.env.RELEASE_SHA, '${{ inputs.sha || github.sha }}');
  assert.match(prune.run, /prune --sha "\$RELEASE_SHA"$/, 'never a dry run in CI');
  assert.equal(prune['continue-on-error'], undefined, 'best effort lives in the script (exit 0 on a failed delete), not in a masked step');
});

test('CI rules: runner belay, bounded, every step wrapped, tokens through env only, the digest last', () => {
  const j = job();
  assert.equal(j['runs-on'], 'belay');
  assert.ok(Number.isInteger(j['timeout-minutes']) && j['timeout-minutes'] <= 20);
  const runs = j.steps.filter((s) => s.run);
  for (const s of runs.slice(0, -1)) assert.match(s.run, /^bash scripts\/ci-log-step\.sh pdlc-release-[a-z-]+ /, s.name);
  for (const s of runs) assert.doesNotMatch(s.run, /\$\{\{/, `no expression in the command line: ${s.name}`);
  for (const s of [step(/pdlc-release\.mjs plan/), step(/pdlc-release\.mjs publish/), step(/pdlc-release\.mjs prune/)]) {
    assert.equal(s.env.GITHUB_TOKEN, '${{ github.token }}');
    assert.equal(s.env.PDLC_RELEASE_TOKEN, '${{ secrets.PDLC_RELEASE_TOKEN }}');
  }
  for (const s of [step(/pdlc:pack/), step(/install-pnpm/), step(/pnpm install/)]) assert.equal(s.env, undefined, `no token in ${s.name}`);
  const digest = j.steps.at(-1);
  assert.equal(digest.if, 'always()');
  assert.equal(digest['continue-on-error'], true);
  assert.match(digest.run, /ci-failure-digest\.mjs/);
});

test('not a required check, and the runbooks say how to install from the release', () => {
  assert.match(read('docs/runbooks/ci.md'), /`pdlc-release`[^\n]*not a required check/);
  const pdlc = read('docs/runbooks/pdlc.md');
  assert.match(pdlc, /Releases/);
  assert.match(pdlc, /pdlc-v<version>/);
  assert.match(pdlc, /pnpm nx run pdlc:pack/, 'pack stays the way to build an unreleased version');
});
