// Feature 026 (T056): the advisory check that runs before every bot run (research R13, data-model.md "Advisory check
// result"). It runs the SCA audit scanners and the SAST gate on main, and posts the NON-required status
// `dependency-advisories` with the run's GITHUB_TOKEN: success, failure, or error for "unable to check" — never
// success when a scanner could not reach its advisory source. It files no backlog item: security-heal does that.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { runAdvisoryCheck, auditScanners, makeStatusPoster, STATUS_CONTEXT, main } from '../dependency-advisory-check.mjs';

const TRANSPORT = '[osv-scanner] TRANSPORT/SERVICE ERROR — the advisory service could not be reached, so this is NOT a security finding';
const gateOut = (n) => `── SAST/SCA gate summary ──\nBlocking (un-allowlisted): ${n}\nWarnings (non-blocking — Medium/Low or dev-scope): 0\n`;

/** A process runner double: answers each command by its script name, recording every call. */
function runner({ scan = { status: 0, stdout: 'scope=full findings=0', stderr: '' }, gate = { status: 0, stdout: gateOut(0), stderr: '' } } = {}) {
  const calls = [];
  const run = (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    if (args[0].endsWith('sast-scan.mjs')) return scan;
    if (args[0].endsWith('check-sast-findings.mjs')) return gate;
    throw new Error(`unexpected command ${args[0]}`);
  };
  return { run, calls };
}
const posts = () => {
  const sent = [];
  return { sent, post: async (state, description) => { sent.push({ state, description }); } };
};

describe('runAdvisoryCheck (data-model.md Advisory check result.state)', () => {
  test('findings give failure and verdict=fail findings=n', async () => {
    const r = runner({ gate: { status: 1, stdout: gateOut(3), stderr: '' } });
    const p = posts();
    const out = await runAdvisoryCheck({ run: r.run, post: p.post, enabled: ['semgrep', 'pnpm-audit'], log: () => {} });
    assert.deepEqual(out, { state: 'failure', verdict: 'fail', findings: 3, line: 'verdict=fail findings=3' });
    assert.deepEqual(p.sent, [{ state: 'failure', description: 'findings=3: un-allowlisted advisories on main' }]);
  });

  test('a clean scan gives success and verdict=pass findings=0', async () => {
    const p = posts();
    const out = await runAdvisoryCheck({ run: runner().run, post: p.post, enabled: ['pnpm-audit'], log: () => {} });
    assert.equal(out.line, 'verdict=pass findings=0');
    assert.equal(p.sent[0].state, 'success');
  });

  test('a transport error from scanner-retry gives error and verdict=unable, never success', async () => {
    const r = runner({ scan: { status: 1, stdout: '', stderr: TRANSPORT } });
    const p = posts();
    const out = await runAdvisoryCheck({ run: r.run, post: p.post, enabled: ['pnpm-audit'], log: () => {} });
    assert.equal(out.state, 'error');
    assert.equal(out.line, 'verdict=unable findings=0');
    assert.match(p.sent[0].description, /advisory source could not be reached/);
    assert.equal(r.calls.length, 1, 'the gate does not run on a scan that could not complete');
  });

  test('any other scan failure is unable to check too, never a pass', async () => {
    const p = posts();
    const out = await runAdvisoryCheck({ run: runner({ scan: { status: 2, stdout: '', stderr: 'usage error' } }).run, post: p.post, enabled: ['pnpm-audit'], log: () => {} });
    assert.equal(out.state, 'error');
    assert.match(p.sent[0].description, /scan exited 2/);
  });

  test('a gate that fails without a readable count is unable to check, not a pass', async () => {
    const out = await runAdvisoryCheck({ run: runner({ gate: { status: 1, stdout: 'crashed', stderr: '' } }).run, post: posts().post, enabled: ['pnpm-audit'], log: () => {} });
    assert.equal(out.state, 'error');
  });

  test('it runs only the audit scanners the SAST config enables, in full scope', async () => {
    const r = runner();
    await runAdvisoryCheck({ run: r.run, post: posts().post, enabled: ['semgrep', 'cargo-audit', 'pnpm-audit'], log: () => {} });
    assert.match(r.calls[0], /sast-scan\.mjs --scope full --only cargo-audit,pnpm-audit$/);
    assert.match(r.calls[1], /check-sast-findings\.mjs$/);
  });

  test('no audit scanner enabled is unable to check', async () => {
    const out = await runAdvisoryCheck({ run: runner().run, post: posts().post, enabled: ['semgrep'], log: () => {} });
    assert.equal(out.state, 'error');
  });

  test('auditScanners drops semgrep, keeping the config order', () => {
    assert.deepEqual(auditScanners(['semgrep', 'pip-audit', 'pnpm-audit']), ['pip-audit', 'pnpm-audit']);
  });
});

describe('makeStatusPoster: GITHUB_TOKEN, never CI_DIGEST_TOKEN', () => {
  const ENV = { GITHUB_SERVER_URL: 'https://forge.example', GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: 'c'.repeat(40), GITHUB_RUN_NUMBER: '9', GITHUB_TOKEN: 'run-token', CI_DIGEST_TOKEN: 'digest-token' };

  test('posts dependency-advisories on the run commit with the run token, and files nothing else', async () => {
    const calls = [];
    const post = makeStatusPoster({ env: ENV, fetchImpl: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 201 }; } });
    await post('success', 'findings=0');
    assert.equal(calls.length, 1, 'one status, no backlog item');
    assert.equal(calls[0].url, `https://forge.example/api/v1/repos/o/r/statuses/${'c'.repeat(40)}`);
    assert.equal(calls[0].init.headers.Authorization, 'token run-token');
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.context, STATUS_CONTEXT);
    assert.equal(STATUS_CONTEXT, 'dependency-advisories');
    assert.equal(body.state, 'success');
  });

  test('a refused post throws, naming the status', async () => {
    const post = makeStatusPoster({ env: ENV, fetchImpl: async () => ({ ok: false, status: 403 }) });
    await assert.rejects(post('success', 'x'), /dependency-advisories.*403/);
  });

  test('a missing GITHUB_TOKEN is refused before any request', () => {
    assert.throws(() => makeStatusPoster({ env: { ...ENV, GITHUB_TOKEN: '' }, fetchImpl: async () => { throw new Error('must not call'); } }), /GITHUB_TOKEN/);
  });
});

describe('main: exit codes', () => {
  const quiet = { log: () => {}, error: () => {} };
  const enabled = () => ['pnpm-audit'];
  test('0 on success, 1 on findings or unable (the status is still posted), with --no-post', async () => {
    assert.equal(await main(['--no-post'], { ...quiet, enabled, run: runner().run }), 0);
    assert.equal(await main(['--no-post'], { ...quiet, enabled, run: runner({ gate: { status: 1, stdout: gateOut(2), stderr: '' } }).run }), 1);
    assert.equal(await main(['--no-post'], { ...quiet, enabled, run: runner({ scan: { status: 1, stdout: TRANSPORT, stderr: '' } }).run }), 1);
  });
  test('1 when the status cannot be posted; 2 on an unknown argument; 0 on --help', async () => {
    assert.equal(await main([], { ...quiet, enabled, run: runner().run, env: {} }), 1);
    assert.equal(await main(['--bogus'], quiet), 2);
    assert.equal(await main(['--help'], quiet), 0);
  });
});
