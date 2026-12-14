// Guard for .forgejo/workflows/security-heal.yml (ADR-0007): the daily audit of main that opens a
// self-merging fix PR as the dependency bot. Each assertion is a property whose loss would be silent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = join(ROOT, '.forgejo', 'workflows', 'security-heal.yml');
const raw = () => readFileSync(FILE, 'utf8');
const wf = () => parse(raw());
const steps = () => wf().jobs.heal.steps;
const stepNamed = (re) => steps().find((s) => re.test(s.name ?? ''));

test('triggers: daily 00:45 UTC, before the bot\'s 01:17 security run; a dispatch is a dry run by default; never on a PR', () => {
  const on = wf().on;
  assert.deepEqual(on.schedule.map((s) => s.cron), ['45 0 * * *']);
  assert.equal(on.workflow_dispatch.inputs.dryRun.default, true);
  assert.ok(!('pull_request' in on) && !('push' in on), 'a token that can push must never run on PR code');
});

test('runs on the belay container runner, one run at a time', () => {
  assert.equal(wf().jobs.heal['runs-on'], 'belay');
  assert.equal(wf().concurrency['cancel-in-progress'], false);
});

test('the checkout does not persist the run token: the push credential is the only one in the job', () => {
  const co = steps().find((s) => /actions\/checkout@/.test(s.uses ?? ''));
  assert.equal(co.with['persist-credentials'], false);
  assert.equal(co.with.ref, 'main');
});

test('the bot token reaches the heal step only, as SECURITY_HEAL_TOKEN', () => {
  const heal = stepNamed(/heal what is mechanical/);
  assert.equal(heal.env.SECURITY_HEAL_TOKEN, '${{ secrets.RENOVATE_TOKEN }}');
  assert.match(heal.run, /node scripts\/security-heal\.mjs \$APPLY --verdict-out /);
  const holders = steps().filter((s) => JSON.stringify(s).includes('RENOVATE_TOKEN'));
  assert.deepEqual(holders.map((s) => s.name), [heal.name]);
});

test('--apply is passed on the schedule, and on a dispatch only when dryRun is unticked', () => {
  assert.equal(stepNamed(/heal what is mechanical/).env.APPLY,
    "${{ (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && !inputs.dryRun)) && '--apply' || '' }}");
});

test('the verdict status and the failure digest always run, after the heal', () => {
  const names = steps().map((s) => s.name ?? s.uses);
  const verdict = stepNamed(/verdict status/);
  const digest = stepNamed(/failure digest/);
  assert.equal(verdict.if, 'always()');
  assert.match(verdict.run, /--publish-verdict security-heal-verdict\.txt/);
  assert.equal(digest.if, 'always()');
  assert.ok(names.indexOf(verdict.name) > names.indexOf(stepNamed(/heal what is mechanical/).name));
});

// Feature 026 (T022): Forgejo native auto-merge is retired. The controller (dependency-automerge.yml) merges the heal
// PR under the policy's security-heal entry, so neither the workflow nor its script may ask the forge to merge.
test('no merge_when_checks_succeed in the heal workflow or its script: the controller merges the heal PR', () => {
  assert.doesNotMatch(raw(), /merge_when_checks_succeed/);
  assert.doesNotMatch(readFileSync(join(ROOT, 'scripts', 'security-heal.mjs'), 'utf8'), /merge_when_checks_succeed/);
});
