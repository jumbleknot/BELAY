// Saved settings on the real file system (feature 024: FR-008, FR-010; edge cases "damaged or partly
// written" and "two processes at once"). No doubles of any kind: only the file functions run, on
// records whose forge_token.dpapi is an opaque string, so nothing is substituted. The DPAPI round
// trip itself is a workstation measurement (tasks T024).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, writeFileSync, mkdirSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { settingsPath, writeSaved, readSavedRecord, WriteRefused } from '../../src/saved-settings.mjs';

const base = mkdtempSync(join(tmpdir(), 'pdlc-saved-it-'));
test.after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;
const fresh = () => { const local = join(base, `local-${n += 1}`); mkdirSync(local); return settingsPath({ LOCALAPPDATA: local }); };
const rec = (owner) => ({
  format: 1, forge_url: 'https://forge.example', forge_owner: owner, clone_root: base,
  forge_token: { dpapi: `opaque-${owner}` }, saved_by: '0.2.13',
});

test('racing writers leave exactly one complete record, one of theirs, and no tmp files', async () => {
  const path = fresh();
  const owners = Array.from({ length: 12 }, (_, i) => `writer${i}`);
  await Promise.all(owners.map((o) => writeSaved(path, rec(o), { allowed: path })));
  const got = readSavedRecord(path);
  assert.ok(got, 'the file is not a complete record');
  assert.ok(owners.includes(got.forge_owner));
  assert.deepEqual(got, rec(got.forge_owner));
  assert.deepEqual(readdirSync(dirname(path)), ['settings.json']);
});

test('a crash between the tmp write and the rename leaves the previous record readable', async () => {
  const path = fresh();
  await writeSaved(path, rec('before'), { allowed: path });
  writeFileSync(`${path}.999-crash.tmp`, '{"format":1,"forge_owner":"half');
  assert.deepEqual(readSavedRecord(path), rec('before'));
});

test('a damaged settings.json is no record, and the next write replaces it whole', async () => {
  const path = fresh();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '{"format":1,"forge_ow');
  assert.equal(readSavedRecord(path), null);
  await writeSaved(path, rec('after'), { allowed: path });
  assert.deepEqual(readSavedRecord(path), rec('after'));
});

test('a stale tmp file (> 1 hour) is removed by the next write; a recent one is kept', async () => {
  const path = fresh();
  mkdirSync(dirname(path), { recursive: true });
  const stale = `${path}.1-stale.tmp`;
  const recent = `${path}.2-recent.tmp`;
  writeFileSync(stale, 'x');
  writeFileSync(recent, 'x');
  const old = new Date(Date.now() - 2 * 3600_000);
  utimesSync(stale, old, old);
  await writeSaved(path, rec('w'), { allowed: path });
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(recent), true);
});

test('a write to any other path is refused and the folder is unchanged (write allowlist, FR-008)', async () => {
  const path = fresh();
  await writeSaved(path, rec('ok'), { allowed: path });
  const before = readdirSync(dirname(path)).sort();
  for (const target of [join(dirname(path), 'other.json'), join(dirname(dirname(path)), 'settings.json')]) {
    await assert.rejects(() => writeSaved(target, rec('evil'), { allowed: path }), WriteRefused);
  }
  assert.deepEqual(readdirSync(dirname(path)).sort(), before);
  assert.equal(existsSync(join(dirname(dirname(path)), 'settings.json')), false);
  assert.deepEqual(readSavedRecord(path), rec('ok'));
});
