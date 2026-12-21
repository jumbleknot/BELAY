// Guard for .forgejo/workflows/renovate.yml (feature 011, contracts/workflow.md).
//
// The bot holds a token that can push branches, so its workflow's shape is load-bearing. MCM measured
// most of these failures on real runs:
//   - a job on the wrong Node version;
//   - a dispatch that created PRs by accident;
//   - Docker Hub paging past page 10;
//   - a verdict that a scheduled run could not report.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = join(ROOT, '.forgejo', 'workflows', 'renovate.yml');
const raw = () => readFileSync(FILE, 'utf8');
const wf = () => parse(raw());
const job = () => wf().jobs.renovate;
const steps = () => job().steps;
const idx = (re) => steps().findIndex((s) => re.test(`${s.name ?? ''} ${s.uses ?? ''} ${s.run ?? ''}`));
const stepEnv = (re) => ({ ...(job().env ?? {}), ...(steps()[idx(re)]?.env ?? {}) });

test('triggers: the two crons and dispatch, never a pull request', () => {
  const on = wf().on;
  assert.deepEqual(Object.keys(on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(on.schedule.map((s) => s.cron), ['17 1,7,13,19 * * *', '0 5 * * 3']);
});

test('a dispatch defaults to a dry run (FR-016)', () => {
  const input = wf().on.workflow_dispatch.inputs.dryRun;
  assert.deepEqual([input.type, input.default], ['boolean', true]);
  assert.match(job().env.RENOVATE_DRY_RUN, /workflow_dispatch.*inputs\.dryRun.*'full'/);
});

test('runs on the belay container runner, never the belay-host host runner, one run at a time', () => {
  assert.equal(job()['runs-on'], 'belay');
  assert.deepEqual(wf().concurrency, { group: 'renovate', 'cancel-in-progress': false });
});

test('setup-node comes before the pnpm install', () => {
  const node = idx(/actions\/setup-node@[0-9a-f]{40}/);
  assert.ok(node >= 0);
  assert.ok(node < idx(/install-pnpm\.sh/), 'setup-node must precede install-pnpm.sh');
});

test('the preflight checks RENOVATE_TOKEN from the environment, never on argv, before Renovate runs', () => {
  const at = idx(/--preflight/);
  assert.ok(at >= 0, 'no preflight step');
  const pre = steps()[at];
  assert.equal(pre.env.RENOVATE_TOKEN, '${{ secrets.RENOVATE_TOKEN }}');
  assert.doesNotMatch(pre.run, /curl|RENOVATE_TOKEN/, 'the token must not be on a command line');
  assert.ok(at < idx(/^Run Renovate /), 'the preflight must precede the run');
});

test('the validator and the run use the same version expression, installed --before', () => {
  const version = /\$\(node scripts\/check-renovate-config\.mjs --print-renovate-version\)/;
  for (const re of [/renovate-config-validator --strict --no-global renovate\.json/, /^Run Renovate /]) {
    const s = steps()[idx(re)];
    assert.ok(s, String(re));
    assert.match(s.run, version);
    assert.match(s.run, /--before=/);
  }
});

test('the run environment: platform, endpoint, no autodiscover, no onboarding, docker pages, allowed commands, JSON log', () => {
  const env = stepEnv(/^Run Renovate /);
  // `forgejo`, never `gitea`: Renovate is removing Forgejo support from its gitea platform (item #70).
  assert.equal(env.RENOVATE_PLATFORM, 'forgejo', 'the gitea platform is losing Forgejo support upstream');
  assert.equal(env.RENOVATE_ENDPOINT, '${{ github.server_url }}/api/v1/');
  assert.equal(env.RENOVATE_REPOSITORIES, '${{ github.repository }}');
  assert.equal(String(env.RENOVATE_AUTODISCOVER), 'false');
  assert.equal(String(env.RENOVATE_ONBOARDING), 'false');
  assert.equal(env.RENOVATE_REQUIRE_CONFIG, 'required');
  assert.ok(Number(env.RENOVATE_DOCKER_MAX_PAGES) <= 10, 'Docker Hub refuses page 11');
  assert.match(env.RENOVATE_ALLOWED_COMMANDS, /refresh-pin-checksum/);
  assert.equal(env.LOG_FORMAT, 'json');
  assert.ok(env.RENOVATE_LOG_FILE);
  assert.equal(env.RENOVATE_TOKEN, '${{ secrets.RENOVATE_TOKEN }}');
});

test('the verdict runs always() and publishes renovate/verdict', () => {
  const v = steps()[idx(/--run-verdict/)];
  assert.ok(v, 'no verdict step');
  assert.match(String(v.if), /always\(\)/);
  assert.match(v.run, /--publish-verdict/);
  assert.equal(v.env.GITHUB_TOKEN, '${{ github.token }}');
});

test('a dispatch publishes its resolved mode as renovate/mode, never failing the run', () => {
  const m = steps()[idx(/renovate\/mode/)];
  assert.ok(m, 'no mode step');
  assert.match(String(m.if), /always\(\).*workflow_dispatch/);
  assert.match(m.run, /check-renovate-config\.mjs --publish-mode/);
  assert.equal(m.env.GITHUB_TOKEN, '${{ github.token }}');
  assert.equal(m['continue-on-error'], true);
});

test('every run: step goes through ci-log-step.sh, and the failure digest is last', () => {
  const all = steps();
  const last = all.at(-1);
  assert.match(last.run, /ci-failure-digest\.mjs/);
  assert.match(String(last.if), /always\(\)/);
  for (const s of all.slice(0, -1).filter((x) => x.run)) assert.match(s.run, /^bash scripts\/ci-log-step\.sh /, s.name);
});

test('no ANTHROPIC_API_KEY and no tailnet host literal', () => {
  assert.doesNotMatch(raw(), /ANTHROPIC_API_KEY/);
  assert.doesNotMatch(raw(), /\.ts\.net/);
});

test('freshness: the health-report watchdog runs before the verdict, always(), and the verdict reads its file (feature 012, R6)', () => {
  const w = idx(/renovate-health\.mjs --check-freshness --out health-freshness\.txt/);
  const v = idx(/--run-verdict/);
  assert.ok(w >= 0, 'no freshness watchdog step');
  assert.ok(w < v, 'the watchdog must run before the verdict, so one record tells the truth');
  assert.match(String(steps()[w].if), /always\(\)/);
  assert.equal(steps()[w].env.GITHUB_TOKEN, '${{ github.token }}');
  assert.match(steps()[v].run, /--health-freshness health-freshness\.txt/);
});

// ── Feature 026 (T057, research R13, contracts/workflows.md): the advisory check runs before every bot run ────────
import { REQUIRED_CONTEXT_GLOBS } from '../ci-status.mjs';

const advisoryJob = () => wf().jobs['advisory-check'];

test('the advisory-check job exists on the belay runner, never belay-host', () => {
  assert.ok(advisoryJob(), 'renovate.yml has no advisory-check job');
  assert.equal(advisoryJob()['runs-on'], 'belay');
});

test('the renovate job needs advisory-check, and runs anyway unless the run was cancelled (FR-024)', () => {
  assert.deepEqual([].concat(job().needs ?? []), ['advisory-check']);
  assert.equal(job().if, '${{ !cancelled() }}');
});

test('the advisory status is posted with the run token, never CI_DIGEST_TOKEN (MCM run 9280: a 403)', () => {
  const step = advisoryJob().steps.find((s) => /dependency-advisory-check\.mjs/.test(s.run ?? ''));
  assert.ok(step, 'no step runs dependency-advisory-check.mjs');
  assert.equal(step.env?.GITHUB_TOKEN, '${{ github.token }}');
  assert.doesNotMatch(JSON.stringify(step), /CI_DIGEST_TOKEN/, 'the status step carries the run token only');
});

test('the advisory job publishes a failure digest, the one step that carries CI_DIGEST_TOKEN', () => {
  const steps = advisoryJob().steps;
  const digest = steps.find((s) => /ci-failure-digest\.mjs/.test(s.run ?? ''));
  assert.ok(digest, 'check-ci-digest-coverage.mjs requires a failure-digest step in every job');
  assert.equal(digest.if, 'always()');
  assert.equal(digest['continue-on-error'], true);
  assert.equal(steps.at(-1), digest, 'the digest step is last');
  assert.deepEqual(steps.filter((s) => /CI_DIGEST_TOKEN/.test(JSON.stringify(s))), [digest]);
});

test('the advisory scan runs as the step advisory-check, the name the failure-cause signature matches', () => {
  const step = advisoryJob().steps.find((s) => /dependency-advisory-check\.mjs/.test(s.run ?? ''));
  assert.match(step.run, /ci-log-step\.sh advisory-check node scripts\/dependency-advisory-check\.mjs/);
});

test('the advisory job installs dependencies before the check (it imports sast-scan.mjs, which imports yaml)', () => {
  const runs = advisoryJob().steps.map((s) => s.run ?? '');
  const install = runs.findIndex((r) => /pnpm install --frozen-lockfile/.test(r));
  const check = runs.findIndex((r) => /dependency-advisory-check\.mjs/.test(r));
  assert.ok(install !== -1 && install < check, 'pnpm install must come before the check');
});

test('dependency-advisories is never a required context (data-model.md Advisory check result)', () => {
  const globRe = (g) => new RegExp(`^${g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
  for (const g of REQUIRED_CONTEXT_GLOBS) assert.doesNotMatch('dependency-advisories', globRe(g), g);
  const documented = readFileSync(join(ROOT, 'docs', 'runbooks', 'ci.md'), 'utf8').match(/`[a-z-]+ \/ [a-z-]+ \(pull_request\)`/g) ?? [];
  assert.ok(documented.length > 0, 'the runbook names the required contexts');
  for (const c of documented) assert.notEqual(c.slice(1, -1), 'dependency-advisories');
});

// ── Feature 026, Story 11: the digest recorder feeds Renovate the commit it verified (rule C13 holds the config half) ──
const recorder = () => steps()[idx(/digest-recorder\.mjs/)];

test('the recorder runs before Renovate, never stops it, and carries only the bot token', () => {
  assert.ok(recorder(), 'no recorder step');
  assert.ok(idx(/digest-recorder\.mjs/) < idx(/^Run Renovate /));
  assert.equal(recorder()['continue-on-error'], true);
  assert.deepEqual(recorder().env, { RENOVATE_TOKEN: '${{ secrets.RENOVATE_TOKEN }}' });
});

test('a dry-run dispatch records nothing: its promise is that it creates nothing (FR-016)', () => {
  assert.match(recorder().run, /record \$\{\{ env\.RENOVATE_DRY_RUN && '--dry-run' \|\| '' \}\}/);
});

test('Renovate reads the record at the recorder\'s verified commit, with the token scoped to the raw endpoint', () => {
  const env = stepEnv(/^Run Renovate /);
  const fill = (v) => JSON.parse(v.replace(/\$\{\{\s*([^}]*?)\s*\}\}/g, '<$1>'));
  const url = fill(env.RENOVATE_CUSTOM_DATASOURCES)['digest-record'].defaultRegistryUrlTemplate;
  assert.equal(url, `<github.server_url>/api/v1/repos/<github.repository>/raw/records/{{{replace ':' '/' packageName}}}.json?ref=<steps.${recorder().id}.outputs.ref>`);
  assert.deepEqual(fill(env.RENOVATE_HOST_RULES), [{ matchHost: '<github.server_url>/api/v1/repos/<github.repository>/raw/', token: '<secrets.RENOVATE_TOKEN>', allowInternal: true }]);
});
