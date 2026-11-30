// The contract-file list (feature 022; data-model.md LibraryList). check_setup compares an adopting repository's copies
// of BELAY's proposal-contract libraries and fixtures with contract/library-files.json. This guard keeps that list
// equal to BELAY's own copies, so adopters are never compared against a stale master (US2-AC1). pdlc:test declares the
// listed paths as Nx inputs, so a change to one re-runs this rather than replaying a cached pass (US2-AC2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CONTRACT_FILES, LIST_PATH, computeManifest, describeStale, fingerprint } from '../../scripts/contract-manifest.mjs';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const committed = JSON.parse(readFileSync(new URL('../../contract/library-files.json', import.meta.url), 'utf8'));

test('022 US2-AC1: the committed list equals the fingerprints of BELAY\'s own copies', () => {
  const now = computeManifest(ROOT);
  assert.deepEqual(committed, now, describeStale(committed, now));
});

test('022: the list names the six contract libraries and the three trailer fixtures, sorted by path', () => {
  assert.deepEqual(committed.files.map((f) => f.path), [...CONTRACT_FILES].sort());
  assert.equal(CONTRACT_FILES.length, 9);
  for (const f of committed.files) assert.match(f.sha256, /^[0-9a-f]{64}$/);
});

test('022 US1-AC3: a CRLF copy has the same fingerprint as the LF original', () => {
  assert.equal(fingerprint('a\r\nb\r\n'), fingerprint('a\nb\n'));
  assert.notEqual(fingerprint('a\nb\n'), fingerprint('a\nc\n'));
});

test('022: a stale list\'s message names each changed file and the command that regenerates the list', () => {
  const now = { files: [{ path: 'scripts/lib/a.mjs', sha256: '1'.repeat(64) }, { path: 'scripts/lib/b.mjs', sha256: '2'.repeat(64) }] };
  const old = { files: [{ path: 'scripts/lib/a.mjs', sha256: '1'.repeat(64) }, { path: 'scripts/lib/b.mjs', sha256: '3'.repeat(64) }] };
  const msg = describeStale(old, now);
  assert.match(msg, /scripts\/lib\/b\.mjs/);
  assert.doesNotMatch(msg, /scripts\/lib\/a\.mjs/);
  assert.match(msg, /node mcp-servers\/pdlc\/scripts\/contract-manifest\.mjs --write/);
  assert.equal(LIST_PATH, 'mcp-servers/pdlc/contract/library-files.json');
});
