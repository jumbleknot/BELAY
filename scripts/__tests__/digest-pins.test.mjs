// The tag-and-digest pin reader the digest recorder and the weekly report share (feature 026, Story 11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findPins, normaliseImage, readPins, recordPath } from '../lib/digest-pins.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const A = `sha256:${'a'.repeat(64)}`;

test('findPins reads the image, digest, line and the stamp directly above it', () => {
  assert.deepEqual(findPins(`# x\n# renovate-matured: 20261219173941\nFROM node:26-bookworm@${A}\n`), [
    { line: 3, image: 'node:26-bookworm', name: 'node', tag: '26-bookworm', digest: A, stamp: '20261219173941' },
  ]);
});

test('findPins: a stamp that is not directly above, or not 14 digits, is no stamp', () => {
  for (const above of ['# renovate-matured: 20261219173941\n', '# renovate-matured: 2026\n', '']) {
    const gap = above.includes('20261219173941') ? '\n' : '';
    assert.equal(findPins(`${above}${gap}FROM --platform=linux/amd64 node:26@${A} AS base\n`)[0].stamp, null);
  }
});

test('findPins: COPY --from is a pin; a bare tag, a digest without a tag and a comment are not', () => {
  assert.equal(findPins(`COPY --from=ghcr.io/astral-sh/uv:0.14.0@${A} /uv /uv\n`)[0].image, 'ghcr.io/astral-sh/uv:0.14.0');
  assert.deepEqual(findPins(`FROM node:26\nFROM node@${A}\n# FROM node:26@${A}\n`), []);
});

test('normaliseImage makes Docker Hub explicit and keeps another registry', () => {
  assert.deepEqual(normaliseImage('node'), { registry: 'docker.io', repository: 'library/node' });
  assert.deepEqual(normaliseImage('grafana/k6'), { registry: 'docker.io', repository: 'grafana/k6' });
  assert.deepEqual(normaliseImage('ghcr.io/a/b'), { registry: 'ghcr.io', repository: 'a/b' });
  assert.deepEqual(normaliseImage('localhost:5000/a'), { registry: 'localhost:5000', repository: 'a' });
});

test('recordPath is what the workflow\'s datasource template builds from the image as written', () => {
  assert.equal(recordPath('node:26-bookworm'), 'records/node/26-bookworm.json');
  assert.equal(recordPath('ghcr.io/astral-sh/uv:0.14.0'), 'records/ghcr.io/astral-sh/uv/0.14.0.json');
});

test('readPins walks Dockerfiles only, and never a test fixture or node_modules', () => {
  const root = mkdtempSync(join(tmpdir(), 'pins-'));
  try {
    for (const f of ['a/x.Dockerfile', 'Dockerfile', 'node_modules/y/Dockerfile', 'scripts/__tests__/Dockerfile', 'README.md']) {
      mkdirSync(dirname(join(root, f)), { recursive: true });
      writeFileSync(join(root, f), `FROM node:26@${A}\n`);
    }
    assert.deepEqual(readPins(root).map((p) => p.path), ['Dockerfile', 'a/x.Dockerfile']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the real tree: the dev-container base image is a stamped pin', () => {
  const pin = readPins(ROOT).find((p) => p.path === '.devcontainer/toolchain.Dockerfile');
  assert.equal(pin?.image, 'node:26-bookworm');
  assert.match(pin.stamp ?? '', /^\d{14}$/, 'the FROM line has no renovate-matured stamp above it');
});
