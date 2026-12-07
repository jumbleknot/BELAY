// The stdio entry point (US5-AC2, FR-004, FR-018): a missing setting stops the server at startup with a
// message naming that setting, and the token is never printed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CANARY } from './helpers/fixtures.mjs';
import { main } from '../../src/server.mjs';

const ENTRY = fileURLToPath(new URL('../../src/server.mjs', import.meta.url));
const cloneRoot = mkdtempSync(join(tmpdir(), 'pdlc-startup-'));
test.after(() => rmSync(cloneRoot, { recursive: true, force: true }));

const settings = () => ({
  PDLC_FORGE_URL: 'https://forge.example',
  PDLC_FORGE_OWNER: 'operator',
  PDLC_FORGE_TOKEN: CANARY,
  PDLC_CLONE_ROOT: cloneRoot,
});

function start(env) {
  return new Promise((resolve) => {
    // Feature 024: every spawned start gets its own empty LOCALAPPDATA, so a real saved-settings
    // file on the machine running the tests can never leak into them.
    const base = { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, LOCALAPPDATA: mkdtempSync(join(cloneRoot, 'local-')) };
    const child = spawn(process.execPath, [ENTRY], { env: { ...base, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { child.kill(); resolve({ code: null, timedOut: true, stdout, stderr }); }, 5000);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, timedOut: false, stdout, stderr }); });
  });
}

for (const variable of ['PDLC_FORGE_URL', 'PDLC_FORGE_OWNER', 'PDLC_FORGE_TOKEN', 'PDLC_CLONE_ROOT']) {
  test(`without ${variable} the server exits non-zero within 5 s, naming it, and never prints the token`, async () => {
    const env = settings();
    delete env[variable];
    const r = await start(env);
    assert.equal(r.timedOut, false, `still running after 5 s; stderr: ${r.stderr}`);
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, new RegExp(variable));
    assert.doesNotMatch(r.stdout + r.stderr, /canary-/);
    assert.equal(r.stdout, '', 'stdout is the protocol stream: nothing is written there on a startup failure');
    for (const line of r.stderr.trim().split('\n')) assert.doesNotThrow(() => JSON.parse(line), `a JSON log line: ${line}`);
  });
}

// --- Feature 024: saved settings (US1-AC1, FR-004, FR-011, contracts C6) ---
// A spawned child cannot take an injected protector, so these start main() in-process with a
// captured stderr, a protector double and an in-memory transport. awaitSave makes main() wait for
// the background save, so its effect can be asserted.

const BLOB = 'QkxPQi1zdGFydHVwLWJsb2I=';
const protector = {
  protect: async (t) => (t === CANARY ? BLOB : 'OTHER-BLOB'),
  unprotect: async (b) => { if (b === BLOB) return CANARY; throw new Error('foreign blob'); },
};

async function startInProcess(env, { dpapi = protector } = {}) {
  const lines = [];
  const stderr = { write: (s) => { lines.push(s); return true; } };
  const [, serverTransport] = InMemoryTransport.createLinkedPair();
  const code = await main({ env, stderr, dpapi, transport: serverTransport, awaitSave: true });
  await serverTransport.close();
  const records = lines.join('').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { code, records, text: lines.join('') };
}

const localWith = (rec) => {
  const local = mkdtempSync(join(cloneRoot, 'local-'));
  if (rec) { mkdirSync(join(local, 'pdlc')); writeFileSync(join(local, 'pdlc', 'settings.json'), JSON.stringify(rec)); }
  return local;
};
const savedRecord = () => ({
  format: 1, forge_url: 'https://forge.example', forge_owner: 'operator', clone_root: cloneRoot,
  forge_token: { dpapi: BLOB }, saved_by: '0.2.13',
});
const emptyHost = {
  PDLC_FORGE_URL: '', PDLC_FORGE_OWNER: '${user_config.forge_owner}', PDLC_FORGE_TOKEN: '', PDLC_CLONE_ROOT: '   ',
};

test('saved settings: empty host settings start from the saved copy, and the started line names the sources', { timeout: 5000 }, async () => {
  const local = localWith(savedRecord());
  const r = await startInProcess({ ...emptyHost, LOCALAPPDATA: local });
  assert.equal(r.code, null, r.text);
  const started = r.records.find((l) => /^started pdlc /.test(l.msg));
  assert.ok(started, r.text);
  assert.deepEqual(started.settings, { forge_url: 'saved', forge_owner: 'saved', forge_token: 'saved', clone_root: 'saved' });
  assert.equal(r.records.some((l) => l.msg === 'saved_settings_written'), false, 'nothing changed, so nothing is written');
  assert.doesNotMatch(r.text, /canary-/);
  assert.ok(!r.text.includes(BLOB));
});

test('saved settings: a first start with host values writes settings.json and logs which settings it saved', { timeout: 5000 }, async () => {
  const local = localWith(null);
  const r = await startInProcess({ ...settings(), LOCALAPPDATA: local });
  assert.equal(r.code, null, r.text);
  const file = join(local, 'pdlc', 'settings.json');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved, { ...savedRecord(), saved_by: saved.saved_by });
  const written = r.records.find((l) => l.msg === 'saved_settings_written');
  assert.ok(written, r.text);
  assert.equal(written.level, 'INFO');
  assert.deepEqual(written.settings, ['forge_url', 'forge_owner', 'forge_token', 'clone_root']);
  assert.doesNotMatch(r.text, /canary-|forge\.example|operator\b(?!")/);
  assert.ok(!r.text.includes(BLOB));
});

test('saved settings: a second start with the same host values writes nothing', { timeout: 5000 }, async () => {
  const local = localWith(savedRecord());
  const file = join(local, 'pdlc', 'settings.json');
  const before = statSync(file).mtimeMs;
  const r = await startInProcess({ ...settings(), LOCALAPPDATA: local });
  assert.equal(r.code, null, r.text);
  assert.equal(statSync(file).mtimeMs, before);
  assert.equal(r.records.some((l) => l.msg === 'saved_settings_written'), false);
  const started = r.records.find((l) => /^started pdlc /.test(l.msg));
  assert.deepEqual(started.settings, { forge_url: 'host', forge_owner: 'host', forge_token: 'host', clone_root: 'host' });
});

test('saved settings: a failed save is one WARN line with no value, and the server still runs', { timeout: 5000 }, async () => {
  const local = localWith(null);
  writeFileSync(join(local, 'pdlc'), 'a file where the folder should be');
  const r = await startInProcess({ ...settings(), LOCALAPPDATA: local });
  assert.equal(r.code, null, r.text);
  const warn = r.records.find((l) => l.msg === 'saved_settings_not_written');
  assert.ok(warn, r.text);
  assert.equal(warn.level, 'WARN');
  assert.doesNotMatch(r.text, /canary-/);
});

test('saved settings are off without a protector (non-Windows): no file is read or written', { timeout: 5000 }, async () => {
  const local = localWith(savedRecord());
  const r = await startInProcess({ ...emptyHost, LOCALAPPDATA: local }, { dpapi: null });
  assert.equal(r.code, 1);
  assert.match(r.text, /PDLC_FORGE_URL is not set/);
  const fresh = localWith(null);
  const r2 = await startInProcess({ ...settings(), LOCALAPPDATA: fresh }, { dpapi: null });
  assert.equal(r2.code, null, r2.text);
  assert.equal(existsSync(join(fresh, 'pdlc')), false);
});

// --- US2 (T017; US2-AC2, US2-AC3, FR-003, FR-009): the host wins, and a failure saves nothing ---

test('host wins: an invalid host value stops the server naming it, with no fallback, and the saved file is untouched', { timeout: 5000 }, async () => {
  const local = localWith(savedRecord());
  const file = join(local, 'pdlc', 'settings.json');
  const bytes = readFileSync(file, 'utf8');
  const mtime = statSync(file).mtimeMs;
  const r = await startInProcess({ ...emptyHost, PDLC_FORGE_URL: 'https://forge.example/some/path', LOCALAPPDATA: local });
  assert.equal(r.code, 1);
  assert.match(r.text, /PDLC_FORGE_URL must be the forge root/);
  assert.doesNotMatch(r.text, /from the saved settings/);
  assert.equal(readFileSync(file, 'utf8'), bytes);
  assert.equal(statSync(file).mtimeMs, mtime);
  assert.doesNotMatch(r.text, /canary-/);
  assert.ok(!r.text.includes(BLOB));
});

test('host wins: neither a host nor a saved value stops the server naming the setting, as before', { timeout: 5000 }, async () => {
  const rec = savedRecord();
  delete rec.forge_owner;
  const r = await startInProcess({ ...emptyHost, LOCALAPPDATA: localWith(rec) });
  assert.equal(r.code, 1);
  assert.match(r.text, /PDLC_FORGE_OWNER is not set; set it in the extension's settings/);
});

test('saved copy: a saved clone folder that no longer exists is named, marked as from the saved settings', { timeout: 5000 }, async () => {
  const r = await startInProcess({ ...emptyHost, LOCALAPPDATA: localWith({ ...savedRecord(), clone_root: join(cloneRoot, 'gone') }) });
  assert.equal(r.code, 1);
  assert.match(r.text, /PDLC_CLONE_ROOT does not exist \(from the saved settings\)/);
});

test('saved copy: a token that does not decrypt is missing, and the message says the saved copy could not be read', { timeout: 5000 }, async () => {
  const r = await startInProcess({ ...emptyHost, LOCALAPPDATA: localWith({ ...savedRecord(), forge_token: { dpapi: 'U09NRU9ORS1FTFNFUy1CTE9C' } }) });
  assert.equal(r.code, 1);
  assert.match(r.text, /PDLC_FORGE_TOKEN is not set/);
  assert.match(r.text, /the saved copy could not be read/);
  assert.ok(!r.text.includes('U09NRU9ORS1FTFNFUy1CTE9C'), 'the stored form is printed');
});
