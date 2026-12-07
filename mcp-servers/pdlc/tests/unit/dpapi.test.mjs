// The DPAPI adapter (feature 024: FR-006, FR-007, contracts C5, research R3). The token reaches
// Windows PowerShell only on stdin and comes back only on stdout: never in the file, argv or env of
// the child. PowerShell is run by its absolute path, with a constant script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDpapi, DpapiError } from '../../src/dpapi.mjs';
import { CANARY } from './helpers/fixtures.mjs';

const BLOB = 'QkxPQi1DQU5BUlktZHBhcGktYmxvYg==';
const ENV = {
  SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\Users\\op', LOCALAPPDATA: 'C:\\Users\\op\\AppData\\Local',
  TEMP: 'C:\\Users\\op\\AppData\\Local\\Temp', PDLC_FORGE_TOKEN: CANARY, PATH: 'C:\\evil;C:\\Windows',
};

/** An execFile double: records each call and the bytes written to the child's stdin. */
function fakeExec(respond) {
  const calls = [];
  const execFile = (file, args, opts, cb) => {
    const call = { file, args, opts, stdin: '' };
    calls.push(call);
    return {
      stdin: {
        end(data) {
          call.stdin += data ?? '';
          const r = respond(call);
          queueMicrotask(() => (r.error ? cb(r.error, '', r.stderr ?? '') : cb(null, r.stdout ?? '', '')));
        },
      },
    };
  };
  return { calls, execFile };
}

const roundTrip = () => fakeExec((c) => (c.stdin.startsWith('protect\n') ? { stdout: `${BLOB}\r\n` } : { stdout: CANARY }));

test('createDpapi is null off Windows: saved settings are then off', () => {
  assert.equal(createDpapi({ env: ENV, platform: 'linux', execFile: () => assert.fail('must not run') }), null);
});

test('protect runs Windows PowerShell by its absolute path, never through PATH', async () => {
  const x = roundTrip();
  const dpapi = createDpapi({ env: ENV, platform: 'win32', execFile: x.execFile });
  assert.equal(await dpapi.protect(CANARY), BLOB);
  assert.equal(x.calls[0].file, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
});

test('the argv is constant: the same encoded script for protect and unprotect, holding no data', async () => {
  const x = roundTrip();
  const dpapi = createDpapi({ env: ENV, platform: 'win32', execFile: x.execFile });
  await dpapi.protect(CANARY);
  await dpapi.unprotect(BLOB);
  assert.deepEqual(x.calls[0].args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-EncodedCommand']);
  assert.equal(x.calls[0].args.length, 4);
  assert.deepEqual(x.calls[0].args, x.calls[1].args);
  const script = Buffer.from(x.calls[0].args[3], 'base64').toString('utf16le');
  assert.match(script, /ProtectedData/);
  assert.match(script, /CurrentUser/);
  assert.match(script, /pdlc-saved-settings-v1/);
});

test('the token is only on stdin, and the blob only on stdin or stdout: never in file, argv or env', async () => {
  const x = roundTrip();
  const dpapi = createDpapi({ env: ENV, platform: 'win32', execFile: x.execFile });
  await dpapi.protect(CANARY);
  await dpapi.unprotect(BLOB);
  for (const c of x.calls) {
    const outside = JSON.stringify({ file: c.file, args: c.args, env: c.opts.env });
    assert.doesNotMatch(outside, new RegExp(CANARY));
    assert.doesNotMatch(outside, new RegExp(BLOB.replace(/[+/=]/g, '\\$&')));
  }
  assert.equal(x.calls[0].stdin, `protect\n${CANARY}`);
  assert.equal(x.calls[1].stdin, `unprotect\n${BLOB}`);
});

test('the child gets a minimal environment and a 30 s timeout, hidden', async () => {
  const x = roundTrip();
  await createDpapi({ env: ENV, platform: 'win32', execFile: x.execFile }).protect(CANARY);
  const { env, timeout, windowsHide } = x.calls[0].opts;
  assert.deepEqual(Object.keys(env).sort(), ['LOCALAPPDATA', 'SystemRoot', 'TEMP', 'USERPROFILE']);
  assert.equal(timeout, 30_000);
  assert.equal(windowsHide, true);
});

test('unprotect returns stdout trimmed', async () => {
  const x = fakeExec(() => ({ stdout: `  ${CANARY}\r\n` }));
  assert.equal(await createDpapi({ env: ENV, platform: 'win32', execFile: x.execFile }).unprotect(BLOB), CANARY);
});

test('a failure or timeout rejects with DpapiError, whose message holds neither the token nor the blob', async () => {
  const failing = [
    { error: Object.assign(new Error(`Command failed: ${CANARY}`), { code: 1 }), stderr: `Exception ${BLOB} ${CANARY}` },
    { error: Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' }) },
  ];
  for (const r of failing) {
    const x = fakeExec(() => r);
    const dpapi = createDpapi({ env: ENV, platform: 'win32', execFile: x.execFile });
    for (const op of [() => dpapi.protect(CANARY), () => dpapi.unprotect(BLOB)]) {
      await assert.rejects(op, (e) => {
        assert.ok(e instanceof DpapiError);
        assert.doesNotMatch(e.message, new RegExp(CANARY));
        assert.ok(!e.message.includes(BLOB));
        return true;
      });
    }
  }
});

test('an empty result is a failure, never an empty token or blob', async () => {
  const x = fakeExec(() => ({ stdout: '\r\n' }));
  const dpapi = createDpapi({ env: ENV, platform: 'win32', execFile: x.execFile });
  await assert.rejects(() => dpapi.protect(CANARY), DpapiError);
  await assert.rejects(() => dpapi.unprotect(BLOB), DpapiError);
});

test('protect refuses a token that is not printable ASCII (the pipe is not UTF-8 safe), running nothing', async () => {
  const x = roundTrip();
  const dpapi = createDpapi({ env: ENV, platform: 'win32', execFile: x.execFile });
  await assert.rejects(() => dpapi.protect('tök€n-with-non-ascii'), DpapiError);
  await assert.rejects(() => dpapi.protect('line\nbreak'), DpapiError);
  assert.equal(x.calls.length, 0);
});
