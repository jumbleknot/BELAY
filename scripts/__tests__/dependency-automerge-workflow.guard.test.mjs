// Feature 026 (T021): the guard for .forgejo/workflows/dependency-automerge.yml, the controller's workflow
// (contracts/workflows.md "New: dependency-automerge.yml"). Each assertion is a property whose loss would be silent:
// a token that can merge must never meet PR code, and the pass must stay one-at-a-time and dry by default.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtinModules } from 'node:module';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WF_DIR = join(ROOT, '.forgejo', 'workflows');
const FILE = join(WF_DIR, 'dependency-automerge.yml');
const raw = () => readFileSync(FILE, 'utf8');
const wf = () => parse(raw());
const job = () => Object.values(wf().jobs)[0];
const steps = () => job().steps;
const stepNamed = (re) => steps().find((s) => re.test(s.name ?? ''));
const controllerStep = () => stepNamed(/controller pass/);

test('triggers: every 30 minutes and dispatch only; a dispatch is a dry run by default; never pull_request or push', () => {
  const on = wf().on;
  assert.deepEqual(on.schedule.map((s) => s.cron), ['*/30 * * * *']);
  assert.equal(on.workflow_dispatch.inputs.dryRun.default, true);
  assert.deepEqual(Object.keys(on).sort(), ['schedule', 'workflow_dispatch']);
});

test('one job, on the belay container runner, one pass at a time and never cancelled', () => {
  assert.equal(Object.keys(wf().jobs).length, 1);
  assert.equal(job()['runs-on'], 'belay');
  assert.equal(wf().concurrency.group, 'dependency-automerge');
  assert.equal(wf().concurrency['cancel-in-progress'], false);
});

test('the checkout is main, without persisted credentials', () => {
  const co = steps().find((s) => /actions\/checkout@/.test(s.uses ?? ''));
  assert.equal(co.with['persist-credentials'], false);
  assert.equal(co.with.ref, 'main');
});

test('Node is set up at the pinned version; no pnpm install (built-ins only)', () => {
  assert.ok(steps().some((s) => /actions\/setup-node@/.test(s.uses ?? '') && s.with?.['node-version']));
  for (const s of steps()) assert.doesNotMatch(String(s.run ?? ''), /pnpm|install-pnpm/, `step ${s.name ?? s.uses} installs workspace dependencies`);
});

test('DEP_AUTOMERGE_TOKEN reaches the controller step only', () => {
  const step = controllerStep();
  assert.ok(step, 'a step named "…controller pass…" exists');
  assert.equal(step.env.DEP_AUTOMERGE_TOKEN, '${{ secrets.DEP_AUTOMERGE_TOKEN }}');
  assert.match(step.run, /node scripts\/dependency-automerge\.mjs \$APPLY/);
  const holders = steps().filter((s) => JSON.stringify(s).includes('DEP_AUTOMERGE_TOKEN'));
  assert.deepEqual(holders.map((s) => s.name), [step.name]);
});

// First live window (2026-12-16, ledger #148): the merging account gets 403 on /branch_protections (admin only), so
// the controller reads the required set with the owner's CI_DIGEST_TOKEN, as renovate-health and branch-reaper do.
test('the controller step reads branch protection with CI_DIGEST_TOKEN', () => {
  assert.equal(controllerStep().env.CI_DIGEST_TOKEN, '${{ secrets.CI_DIGEST_TOKEN }}');
});

test('--apply is passed on the schedule, and on a dispatch only when dryRun is unticked', () => {
  assert.equal(controllerStep().env.APPLY,
    "${{ (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && !inputs.dryRun)) && '--apply' || '' }}");
});

test('the failure digest is the last step and always runs', () => {
  const last = steps().at(-1);
  assert.match(last.name ?? '', /failure digest/);
  assert.equal(last.if, 'always()');
  assert.match(last.run, /node scripts\/ci-failure-digest\.mjs/);
});

test('no workflow with a pull_request trigger references DEP_AUTOMERGE_TOKEN', () => {
  for (const name of readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f))) {
    const text = readFileSync(join(WF_DIR, name), 'utf8');
    const on = parse(text)?.on ?? {};
    const triggers = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(on);
    if (triggers.includes('pull_request') || triggers.includes('pull_request_target')) {
      assert.doesNotMatch(text, /DEP_AUTOMERGE_TOKEN/, `${name} runs on pull requests and must never see the merging token`);
    }
  }
});

test('the controller\'s whole import graph is Node built-ins and repository files only (the job runs no pnpm install)', () => {
  const builtins = new Set(builtinModules);
  const seen = new Set();
  const bare = [];
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gm)) {
      const spec = m[1] ?? m[2];
      if (spec.startsWith('.')) walk(resolve(dirname(file), spec));
      else if (!(spec.startsWith('node:') || builtins.has(spec))) bare.push(`${file.slice(ROOT.length + 1)} imports ${spec}`);
    }
  };
  walk(join(ROOT, 'scripts', 'dependency-automerge.mjs'));
  assert.deepEqual(bare, []);
});
