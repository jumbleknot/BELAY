// Feature 026 (T018, US1-AC9, FR-046, research R9): an image-allowlist entry that matches no image pinned in the tree
// fails scripts:lint. A bot re-pin of a base image therefore goes red on a required check until a person deletes or
// re-keys the entry; the allowlist file's own rule ("re-key an entry whenever its image's pin changes") stops being
// only a signal.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { findStaleEntries, main } from '../check-allowlist-pins.mjs';

const OLD = 'b'.repeat(64);
const NEW = 'c'.repeat(64);
const entry = (image, id = 'CVE-2026-139281') => `- image: '${image}'\n  id: '${id}'\n  justification: 'kernel headers only, not a running kernel'\n  addedBy: 'test'\n  expiry: '2027-01-09'\n`;
const ALLOWLIST = entry(`node:26-bookworm@sha256:${OLD}`);
const dockerfile = (digest) => ({ path: '.devcontainer/toolchain.Dockerfile', content: `FROM node:26-bookworm@sha256:${digest}\nRUN true\n` });

test('an entry whose image regex matches a pinned FROM line passes', () => {
  assert.deepEqual(findStaleEntries({ allowlistText: ALLOWLIST, files: [dockerfile(OLD)] }), []);
});

test('after a re-pin of that FROM line the entry is stale, named by image and id', () => {
  const stale = findStaleEntries({ allowlistText: ALLOWLIST, files: [dockerfile(NEW)] });
  assert.equal(stale.length, 1);
  assert.equal(stale[0].image, `node:26-bookworm@sha256:${OLD}`);
  assert.equal(stale[0].id, 'CVE-2026-139281');
});

test('with the entry deleted the tree passes', () => {
  assert.deepEqual(findStaleEntries({ allowlistText: '[]\n', files: [dockerfile(NEW)] }), []);
});

test('an empty allowlist file passes', () => {
  assert.deepEqual(findStaleEntries({ allowlistText: '# no entries\n', files: [dockerfile(NEW)] }), []);
});

test('an entry matching a workflow image: line passes', () => {
  const files = [{ path: '.forgejo/workflows/ci.yml', content: `jobs:\n  a:\n    container:\n      image: postgres:18@sha256:${OLD}\n` }];
  assert.deepEqual(findStaleEntries({ allowlistText: entry(`postgres:18@sha256:${OLD}`), files }), []);
});

test('main exits 1 and names each stale entry; exits 0 when every entry matches', async () => {
  const out = [];
  const err = [];
  const code = await main([], { allowlistText: ALLOWLIST, collect: () => [dockerfile(NEW)], log: (m) => out.push(m), error: (m) => err.push(m) });
  assert.equal(code, 1);
  assert.match(err.join('\n'), new RegExp(`node:26-bookworm@sha256:${OLD}`));
  assert.match(err.join('\n'), /CVE-2026-139281/);
  assert.equal(await main([], { allowlistText: ALLOWLIST, collect: () => [dockerfile(OLD)], log: () => {}, error: () => {} }), 0);
});

test('main refuses an unknown argument with exit 2', async () => {
  assert.equal(await main(['--fix'], { allowlistText: ALLOWLIST, collect: () => [], log: () => {}, error: () => {} }), 2);
});

test('the real tree passes: the one entry matches the pinned node:26-bookworm digest', async () => {
  const err = [];
  assert.equal(await main([], { log: () => {}, error: (m) => err.push(m) }), 0, err.join('\n'));
});
