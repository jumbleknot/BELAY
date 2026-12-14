#!/usr/bin/env node
// Feature 026 (T061): the advisory check on main, run before every bot run by renovate.yml's `advisory-check` job
// (research R13, contracts/workflows.md, data-model.md "Advisory check result"). An unchanged main can still break
// without a commit when an advisory is published; this check makes that visible on main first.
//
// It runs the SCA audit scanners the SAST config enables (sast-scan.mjs --scope full --only <audit scanners>), then
// the SAST gate (check-sast-findings.mjs), and posts the NON-required status `dependency-advisories` on the run's
// commit with GITHUB_TOKEN (CI_DIGEST_TOKEN was refused this in MCM, run 9280):
//
//   success   the gate passed: no un-allowlisted blocking advisory
//   failure   the gate found some; the description carries findings=<n>
//   error     unable to check: a scanner could not reach its advisory source (scanner-retry.mjs gave up), or the scan
//             or the gate could not complete. Never reported as success.
//
// Its last line is `verdict=<pass|fail|unable> findings=<n>`. It files no backlog item: security-heal does that, one
// per advisory. Exit codes: 0 success posted; 1 failure or error posted, or the status could not be posted (a red
// advisory job turns the run red; the renovate job still runs, `needs` with `!cancelled()`); 2 bad arguments.
//
// Usage: node scripts/dependency-advisory-check.mjs [--no-post]

import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './lib/is-main.mjs';
import { loadEnabledScanners } from './sast-scan.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const STATUS_CONTEXT = 'dependency-advisories';
const TRANSPORT = /TRANSPORT\/SERVICE ERROR — the advisory service could not be reached/;
const USAGE = 'Usage: node scripts/dependency-advisory-check.mjs [--no-post]';

/** The enabled scanners that check dependencies against advisories: every one but Semgrep, in config order. */
export const auditScanners = (enabled) => enabled.filter((s) => s !== 'semgrep');

const tail = (r) => `${r.stdout ?? ''}\n${r.stderr ?? ''}`;

/**
 * Run the check and post its status. `run(cmd, args)` returns `{status, stdout, stderr}`; `post(state, description)`
 * posts the status. Returns `{state, verdict, findings, line}`.
 */
export async function runAdvisoryCheck({ run, post, enabled, log = console.log }) {
  const finish = async (state, findings, description) => {
    const verdict = { success: 'pass', failure: 'fail', error: 'unable' }[state];
    await post(state, description);
    const line = `verdict=${verdict} findings=${findings}`;
    log(line);
    return { state, verdict, findings, line };
  };
  const audit = auditScanners(enabled);
  if (!audit.length) return finish('error', 0, 'unable to check: no audit scanner is enabled in security/sast/scan.yaml');

  const scan = run(process.execPath, ['scripts/sast-scan.mjs', '--scope', 'full', '--only', audit.join(',')]);
  if (scan.status !== 0) {
    if (TRANSPORT.test(tail(scan))) return finish('error', 0, 'unable to check: an advisory source could not be reached (scanner-retry.mjs gave up)');
    return finish('error', 0, `unable to check: the scan exited ${scan.status}`);
  }
  const gate = run(process.execPath, ['scripts/check-sast-findings.mjs']);
  const count = /Blocking \(un-allowlisted\):\s*(\d+)/.exec(tail(gate));
  if (gate.status === 0) return finish('success', count ? Number(count[1]) : 0, 'findings=0: no un-allowlisted advisory on main');
  if (gate.status === 1 && count) return finish('failure', Number(count[1]), `findings=${count[1]}: un-allowlisted advisories on main`);
  return finish('error', 0, `unable to check: the gate exited ${gate.status} without a findings count`);
}

/** The status poster: POST /statuses/<GITHUB_SHA> with the run's GITHUB_TOKEN. Throws when it cannot. */
export function makeStatusPoster({ env = process.env, fetchImpl = fetch } = {}) {
  for (const k of ['GITHUB_TOKEN', 'GITHUB_SERVER_URL', 'GITHUB_REPOSITORY', 'GITHUB_SHA']) {
    if (!env[k]) throw new Error(`${k} is not set: the ${STATUS_CONTEXT} status cannot be posted`);
  }
  const base = env.GITHUB_SERVER_URL.replace(/\/$/, '');
  return async (state, description) => {
    const res = await fetchImpl(`${base}/api/v1/repos/${env.GITHUB_REPOSITORY}/statuses/${env.GITHUB_SHA}`, {
      method: 'POST',
      headers: { Authorization: `token ${env.GITHUB_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ context: STATUS_CONTEXT, state, description: String(description).slice(0, 250),
        target_url: `${base}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_NUMBER ?? ''}` }),
    });
    if (!res.ok) throw new Error(`the ${STATUS_CONTEXT} status was refused: HTTP ${res.status}`);
  };
}

const spawnRun = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  process.stdout.write(r.stdout ?? '');
  process.stderr.write(r.stderr ?? '');
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
};

export async function main(argv = process.argv.slice(2), { env = process.env, log = console.log, error = console.error, run = spawnRun, enabled = loadEnabledScanners, fetchImpl = fetch } = {}) {
  if (argv.includes('--help')) { log(USAGE); return 0; }
  const unknown = argv.filter((a) => a !== '--no-post');
  if (unknown.length) { error(`unknown argument(s): ${unknown.join(' ')}\n${USAGE}`); return 2; }
  try {
    const post = argv.includes('--no-post') ? async (state, d) => log(`[no-post] ${STATUS_CONTEXT} → ${state}: ${d}`) : makeStatusPoster({ env, fetchImpl });
    const r = await runAdvisoryCheck({ run, post, enabled: enabled(), log });
    return r.state === 'success' ? 0 : 1;
  } catch (e) {
    error(`✗ ${e.message}`);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exit(await main());
