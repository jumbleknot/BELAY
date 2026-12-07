// Saved settings (feature 024; data-model.md "Setting" resolution and "Saved settings"; contracts
// C2–C5). The protector is a double here: the real DPAPI round trip is a workstation measurement
// (tasks T024), and the file functions are integration-tested without one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import * as realFs from 'node:fs';
import {
  settingsPath, readSavedRecord, readSaved, resolveSettings, SETTING_NAMES,
  buildRecord, saveIfChanged, writeSaved, WriteRefused,
} from '../../src/saved-settings.mjs';
import { CANARY } from './helpers/fixtures.mjs';

const BLOB = 'QkxPQi1DQU5BUlk=';
const base = mkdtempSync(join(tmpdir(), 'pdlc-saved-'));
test.after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;
const freshLocal = () => { const d = join(base, `local-${n += 1}`); mkdirSync(d); return d; };

/** A protector double: unprotect(BLOB) gives the canary; anything else fails like a foreign blob. */
const protector = {
  protect: async (t) => (t === CANARY ? BLOB : `B64-${t}`),
  unprotect: async (b) => { if (b === BLOB) return CANARY; if (b.startsWith('B64-')) return b.slice(4); throw new Error('foreign blob'); },
};

const record = (over = {}) => ({
  format: 1, forge_url: 'https://forge.example', forge_owner: 'operator', clone_root: base,
  forge_token: { dpapi: BLOB }, saved_by: '0.2.13', ...over,
});
const writeRecord = (path, value) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value)); };

test('settingsPath: <LOCALAPPDATA>/pdlc/settings.json; null when LOCALAPPDATA is unset, blank or relative', () => {
  const local = freshLocal();
  assert.equal(settingsPath({ LOCALAPPDATA: local }), join(local, 'pdlc', 'settings.json'));
  for (const v of [undefined, '', '   ', 'relative/dir']) assert.equal(settingsPath({ LOCALAPPDATA: v }), null, JSON.stringify(v));
});

test('SETTING_NAMES maps each manifest key to its PDLC_* variable (an external contract)', () => {
  assert.deepEqual(SETTING_NAMES, {
    forge_url: 'PDLC_FORGE_URL', forge_owner: 'PDLC_FORGE_OWNER', forge_token: 'PDLC_FORGE_TOKEN', clone_root: 'PDLC_CLONE_ROOT',
  });
});

test('readSavedRecord: a missing file, non-JSON, a non-object or format !== 1 is no record at all', () => {
  const path = settingsPath({ LOCALAPPDATA: freshLocal() });
  assert.equal(readSavedRecord(path), null);
  for (const bad of ['{not json', '[]', 'null', JSON.stringify(record({ format: 2 })), JSON.stringify(record({ format: '1' }))]) {
    writeRecord(path, bad);
    assert.equal(readSavedRecord(path), null, bad);
  }
  writeRecord(path, record());
  assert.deepEqual(readSavedRecord(path), record());
});

test('readSaved: the three plain values, and the token decrypted; the blob is returned for the redactor', async () => {
  const path = settingsPath({ LOCALAPPDATA: freshLocal() });
  writeRecord(path, record());
  const saved = await readSaved(path, protector);
  assert.deepEqual(saved.values, {
    PDLC_FORGE_URL: 'https://forge.example', PDLC_FORGE_OWNER: 'operator', PDLC_CLONE_ROOT: base, PDLC_FORGE_TOKEN: CANARY,
  });
  assert.equal(saved.blob, BLOB);
  assert.equal(saved.tokenUnreadable, false);
});

test('readSaved: a missing or non-string field makes only that value missing', async () => {
  const path = settingsPath({ LOCALAPPDATA: freshLocal() });
  writeRecord(path, record({ forge_owner: 42, clone_root: undefined, forge_token: { dpapi: 7 } }));
  const saved = await readSaved(path, protector);
  assert.deepEqual(saved.values, { PDLC_FORGE_URL: 'https://forge.example' });
  assert.equal(saved.tokenUnreadable, false);
});

test('readSaved: a blob that does not decrypt makes the token missing, with tokenUnreadable', async () => {
  const path = settingsPath({ LOCALAPPDATA: freshLocal() });
  writeRecord(path, record({ forge_token: { dpapi: 'SOMEONE-ELSES-BLOB' } }));
  const saved = await readSaved(path, protector);
  assert.equal(saved.values.PDLC_FORGE_TOKEN, undefined);
  assert.equal(saved.values.PDLC_FORGE_OWNER, 'operator');
  assert.equal(saved.tokenUnreadable, true);
});

test('readSaved: no file, no path or no protector is an empty result, not an error', async () => {
  const empty = { values: {}, blob: null, tokenUnreadable: false, record: null };
  assert.deepEqual(await readSaved(settingsPath({ LOCALAPPDATA: freshLocal() }), protector), empty);
  assert.deepEqual(await readSaved(null, protector), empty);
  const path = settingsPath({ LOCALAPPDATA: freshLocal() });
  writeRecord(path, record());
  assert.deepEqual(await readSaved(path, null), empty);
});

const full = {
  PDLC_FORGE_URL: 'https://forge.example', PDLC_FORGE_OWNER: 'operator', PDLC_FORGE_TOKEN: CANARY, PDLC_CLONE_ROOT: base,
};

test('resolveSettings: every host value set → all from the host, saved ignored', () => {
  const host = { ...full, OTHER: 'kept' };
  const r = resolveSettings(host, { values: { ...full, PDLC_FORGE_OWNER: 'old' } });
  assert.deepEqual(r.env, host);
  assert.deepEqual(r.sources, { forge_url: 'host', forge_owner: 'host', forge_token: 'host', clone_root: 'host' });
});

test('resolveSettings: every host value empty (unset, blank, placeholder) → all from the saved copy', () => {
  const host = { PDLC_FORGE_URL: '', PDLC_FORGE_OWNER: '   ', PDLC_FORGE_TOKEN: '${user_config.forge_token}', OTHER: 'kept' };
  const r = resolveSettings(host, { values: full });
  assert.deepEqual(r.env, { ...full, OTHER: 'kept' });
  assert.deepEqual(r.sources, { forge_url: 'saved', forge_owner: 'saved', forge_token: 'saved', clone_root: 'saved' });
});

test('resolveSettings: neither host nor saved → the variable is removed, so loadConfig names it', () => {
  const r = resolveSettings({ PDLC_FORGE_URL: '${user_config.forge_url}', PDLC_FORGE_OWNER: 'operator' }, { values: {} });
  assert.equal('PDLC_FORGE_URL' in r.env, false);
  assert.equal(r.env.PDLC_FORGE_OWNER, 'operator');
  assert.deepEqual(r.sources, { forge_url: null, forge_owner: 'host', forge_token: null, clone_root: null });
});

test('resolveSettings does not mutate the host environment', () => {
  const host = { PDLC_FORGE_URL: '' };
  resolveSettings(host, { values: full });
  assert.deepEqual(host, { PDLC_FORGE_URL: '' });
});

// --- Saving (T010; US1-AC1, FR-004, FR-008, FR-010) ---

test('buildRecord: format 1, the plain values, the token only as forge_token.dpapi, saved_by the version', async () => {
  const r = await buildRecord(full, protector, { version: '9.9.9' });
  assert.deepEqual(r, {
    format: 1, forge_url: 'https://forge.example', forge_owner: 'operator', clone_root: base,
    forge_token: { dpapi: BLOB }, saved_by: '9.9.9',
  });
  assert.ok(!JSON.stringify(r).includes(CANARY), 'the plain token is in the record');
});

test('buildRecord reuses the previous blob when the token is unchanged (no second protect)', async () => {
  let calls = 0;
  const counting = { ...protector, protect: async (t) => { calls += 1; return protector.protect(t); } };
  const r = await buildRecord(full, counting, { version: '1', previous: { values: full, blob: 'OLD-BLOB' } });
  assert.equal(r.forge_token.dpapi, 'OLD-BLOB');
  assert.equal(calls, 0);
});

const recorder = () => {
  const writes = [];
  return { writes, write: async (target, rec, opts) => { writes.push({ target, rec, opts }); } };
};

test('saveIfChanged: no previous copy → writes all four, returns their names', async () => {
  const path = settingsPath({ LOCALAPPDATA: freshLocal() });
  const w = recorder();
  const changed = await saveIfChanged({ path, values: full, previous: { values: {} }, protector, writeSaved: w.write, version: '1' });
  assert.deepEqual(changed, ['forge_url', 'forge_owner', 'forge_token', 'clone_root']);
  assert.equal(w.writes.length, 1);
  assert.equal(w.writes[0].target, path);
  assert.equal(w.writes[0].opts.allowed, path);
});

test('saveIfChanged: identical values (token compared decrypted) → no write, []', async () => {
  const w = recorder();
  const changed = await saveIfChanged({ path: '/x/pdlc/settings.json', values: full, previous: { values: { ...full }, blob: BLOB }, protector, writeSaved: w.write, version: '1' });
  assert.deepEqual(changed, []);
  assert.equal(w.writes.length, 0);
});

test('saveIfChanged: one value differs → writes, names only that one', async () => {
  const w = recorder();
  const changed = await saveIfChanged({ path: '/x/pdlc/settings.json', values: { ...full, PDLC_FORGE_OWNER: 'someone' }, previous: { values: full, blob: BLOB }, protector, writeSaved: w.write, version: '1' });
  assert.deepEqual(changed, ['forge_owner']);
  assert.equal(w.writes[0].rec.forge_owner, 'someone');
  assert.equal(w.writes[0].rec.forge_token.dpapi, BLOB);
});

test('saveIfChanged: an unreadable saved token counts as changed, so the host token is saved again', async () => {
  const w = recorder();
  const prevValues = { ...full };
  delete prevValues.PDLC_FORGE_TOKEN;
  const changed = await saveIfChanged({ path: '/x/pdlc/settings.json', values: full, previous: { values: prevValues, blob: 'FOREIGN', tokenUnreadable: true }, protector, writeSaved: w.write, version: '1' });
  assert.deepEqual(changed, ['forge_token']);
  assert.equal(w.writes[0].rec.forge_token.dpapi, BLOB);
});

test('saveIfChanged: saved settings off (no path or no protector) → nothing, []', async () => {
  const w = recorder();
  assert.deepEqual(await saveIfChanged({ path: null, values: full, previous: { values: {} }, protector, writeSaved: w.write, version: '1' }), []);
  assert.deepEqual(await saveIfChanged({ path: '/x/s.json', values: full, previous: { values: {} }, protector: null, writeSaved: w.write, version: '1' }), []);
  assert.equal(w.writes.length, 0);
});

test('writeSaved refuses any target but the allowed path, before touching the file system (FR-008)', async () => {
  const local = freshLocal();
  const allowed = settingsPath({ LOCALAPPDATA: local });
  const touched = [];
  const spyFs = new Proxy(realFs, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { touched.push(k); return t[k](...a); } : t[k]) });
  for (const target of [join(local, 'pdlc', 'other.json'), join(local, 'settings.json'), `${allowed}.tmp`, join(local, 'pdlc', '..', 'pdlc', 'x', '..', 'evil.json'), '', null]) {
    await assert.rejects(() => writeSaved(target, record(), { allowed, fs: spyFs }), WriteRefused, String(target));
  }
  await assert.rejects(() => writeSaved(allowed, record(), { allowed: null, fs: spyFs }), WriteRefused);
  assert.deepEqual(touched, []);
});

test('writeSaved: creates the folder if missing, writes a tmp sibling then renames it into place', async () => {
  const local = freshLocal();
  const allowed = settingsPath({ LOCALAPPDATA: local });
  const ops = [];
  const spyFs = new Proxy(realFs, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { ops.push([k, ...a.filter((x) => typeof x === 'string').slice(0, 2)]); return t[k](...a); } : t[k]) });
  await writeSaved(allowed, record(), { allowed, fs: spyFs, pid: 42, random: () => 'abc' });
  assert.deepEqual(JSON.parse(realFs.readFileSync(allowed, 'utf8')), record());
  const tmp = `${allowed}.42-abc.tmp`;
  assert.ok(ops.some(([k, a]) => k === 'mkdirSync' && a === join(local, 'pdlc')));
  assert.ok(ops.some(([k, a]) => k === 'writeFileSync' && a === tmp));
  assert.ok(ops.some(([k, a, b]) => k === 'renameSync' && a === tmp && b === allowed));
  assert.equal(realFs.existsSync(tmp), false);
});

test('writeSaved retries the rename on EPERM/EBUSY (up to 5 attempts), then gives up', async () => {
  const local = freshLocal();
  const allowed = settingsPath({ LOCALAPPDATA: local });
  let failures = 3;
  const flaky = { ...realFs, renameSync: (a, b) => { if (failures > 0) { failures -= 1; throw Object.assign(new Error('busy'), { code: failures % 2 ? 'EPERM' : 'EBUSY' }); } return realFs.renameSync(a, b); } };
  await writeSaved(allowed, record(), { allowed, fs: flaky, delayMs: 1 });
  assert.equal(failures, 0);
  assert.deepEqual(JSON.parse(realFs.readFileSync(allowed, 'utf8')), record());

  let attempts = 0;
  const stuck = { ...realFs, renameSync: () => { attempts += 1; throw Object.assign(new Error('busy'), { code: 'EPERM' }); } };
  await assert.rejects(() => writeSaved(allowed, record({ forge_owner: 'z' }), { allowed, fs: stuck, delayMs: 1 }), { code: 'EPERM' });
  assert.equal(attempts, 5);
});

test('writeSaved: a rename error other than EPERM/EBUSY is not retried', async () => {
  const local = freshLocal();
  const allowed = settingsPath({ LOCALAPPDATA: local });
  let attempts = 0;
  const broken = { ...realFs, renameSync: () => { attempts += 1; throw Object.assign(new Error('nope'), { code: 'ENOSPC' }); } };
  await assert.rejects(() => writeSaved(allowed, record(), { allowed, fs: broken, delayMs: 1 }), { code: 'ENOSPC' });
  assert.equal(attempts, 1);
});

test('writeSaved removes stale tmp siblings (> 1 hour) after a successful save, and only those', async () => {
  const local = freshLocal();
  const allowed = settingsPath({ LOCALAPPDATA: local });
  const dir = dirname(allowed);
  mkdirSync(dir, { recursive: true });
  const old = new Date(Date.now() - 2 * 3600_000);
  const stale = `${allowed}.1-old.tmp`;
  const fresh = `${allowed}.2-new.tmp`;
  const unrelated = join(dir, 'notes.txt');
  for (const f of [stale, fresh, unrelated]) writeFileSync(f, 'x');
  realFs.utimesSync(stale, old, old);
  realFs.utimesSync(unrelated, old, old);
  await writeSaved(allowed, record(), { allowed });
  assert.equal(realFs.existsSync(stale), false);
  assert.equal(realFs.existsSync(fresh), true);
  assert.equal(realFs.existsSync(unrelated), true);
});

// --- US2: a setting the operator types still wins (T016; US2-AC1, SC-004) ---

test('precedence: a host value that differs from the saved one is used, and saved in its place', async () => {
  const otherRoot = mkdtempSync(join(base, 'moved-'));
  const host = { ...full, PDLC_CLONE_ROOT: otherRoot };
  const previous = { values: full, blob: BLOB };
  const r = resolveSettings(host, previous);
  assert.equal(r.sources.clone_root, 'host');
  assert.equal(r.env.PDLC_CLONE_ROOT, otherRoot);
  const w = recorder();
  const changed = await saveIfChanged({ path: '/x/pdlc/settings.json', values: r.env, previous, protector, writeSaved: w.write, version: '1' });
  assert.deepEqual(changed, ['clone_root']);
  assert.equal(w.writes[0].rec.clone_root, otherRoot);
});

test('precedence: a host token equal to the decrypted saved token writes nothing', async () => {
  const r = resolveSettings(full, { values: full, blob: BLOB });
  assert.equal(r.sources.forge_token, 'host');
  const w = recorder();
  assert.deepEqual(await saveIfChanged({ path: '/x/pdlc/settings.json', values: r.env, previous: { values: full, blob: BLOB }, protector, writeSaved: w.write, version: '1' }), []);
  assert.equal(w.writes.length, 0);
});

test('precedence: a new host token replaces the saved one (a rotated token is never brought back)', async () => {
  const rotated = 'rotated-token-0000000000000000000000000000';
  const r = resolveSettings({ ...full, PDLC_FORGE_TOKEN: rotated }, { values: full, blob: BLOB });
  assert.equal(r.env.PDLC_FORGE_TOKEN, rotated);
  const w = recorder();
  const changed = await saveIfChanged({ path: '/x/pdlc/settings.json', values: r.env, previous: { values: full, blob: BLOB }, protector, writeSaved: w.write, version: '1' });
  assert.deepEqual(changed, ['forge_token']);
  assert.equal(w.writes[0].rec.forge_token.dpapi, `B64-${rotated}`);
});
