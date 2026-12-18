// discharge-allowlist (feature 026 amendment, 2026-12-18): a base-image re-pin deletes the image-allowlist entries keyed
// to a pin that is no longer in the tree, as a Renovate post-upgrade task, so the re-pin PR passes check-allowlist-pins
// without a person. It runs in Renovate's own clone, where there is no node_modules: Node built-ins only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { dischargeAllowlist, readEntries, TREE_PATTERNS } from '../lib/allowlist-discharge.mjs';
import { main } from '../discharge-allowlist.mjs';
import { loadAllowlist } from '../check-image-findings.mjs';
import { findStaleEntries } from '../check-allowlist-pins.mjs';
import { DOCKERFILE, COMPOSE, WORKFLOW } from '../image-scan.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OLD = `sha256:${'a'.repeat(64)}`;
const NEW = `sha256:${'b'.repeat(64)}`;
const HEADER = '# Image CVE allowlist.\n#\n# Re-key an entry whenever its image\'s pin changes.\n';
const entry = (digest, id) => [
  `- image: 'node:26-bookworm@${digest}'`,
  `  id: '${id}'`,
  '  justification: >-',
  '    kernel headers in the pinned base;',
  '',
  '    the image BELAY builds upgrades the package.',
  "  addedBy: 'claude (sweep run 1)'",
  "  expiry: '2027-01-09'",
].join('\n');
const PG = "- image: 'postgres:18'\n  id: 'CVE-2026-1'\n  justification: 'x'\n  addedBy: 'y'\n  expiry: '2027-01-09'";
const ALLOW = `${HEADER}${entry(OLD, 'CVE-2026-139281')}\n# The postgres one stays while compose pins it.\n${PG}\n`;
const dockerfile = (digest) => ({ path: '.devcontainer/toolchain.Dockerfile', content: `# base\nFROM node:26-bookworm@${digest}\nRUN true\n` });
const COMPOSE_FILE = { path: 'infrastructure-as-code/db/compose.yaml', content: 'services:\n  db:\n    image: postgres:18\n' };

test('after a re-pin, the entry keyed to the old digest is deleted and every other entry is kept as written', () => {
  const r = dischargeAllowlist({ allowlistText: ALLOW, files: [dockerfile(NEW), COMPOSE_FILE] });
  assert.deepEqual(r.removed.map((e) => e.id), ['CVE-2026-139281']);
  assert.equal(r.text, `${HEADER}# The postgres one stays while compose pins it.\n${PG}\n`);
  assert.deepEqual(loadAllowlist(r.text).map((e) => e.id), ['CVE-2026-1']);
});

test('an entry whose pin is still in the tree is kept, and nothing changes', () => {
  const r = dischargeAllowlist({ allowlistText: ALLOW, files: [dockerfile(OLD), COMPOSE_FILE] });
  assert.deepEqual(r.removed, []);
  assert.equal(r.text, ALLOW);
});

test('the last entry going leaves the header, which parses as an empty allowlist', () => {
  const only = `${HEADER}${entry(OLD, 'CVE-2026-139281')}\n`;
  const r = dischargeAllowlist({ allowlistText: only, files: [dockerfile(NEW)] });
  assert.equal(r.text, HEADER);
  assert.deepEqual(loadAllowlist(r.text), []);
});

test('after a discharge, check-allowlist-pins finds no stale entry (the gate the re-pin PR must pass)', () => {
  const files = [dockerfile(NEW), COMPOSE_FILE];
  assert.equal(findStaleEntries({ allowlistText: ALLOW, files }).length, 1, 'premise: the re-pin strands the entry');
  assert.deepEqual(findStaleEntries({ allowlistText: dischargeAllowlist({ allowlistText: ALLOW, files }).text, files }), []);
});

test('readEntries reads the same images and ids as the yaml-based loader, on the real allowlist too', () => {
  const real = readFileSync(resolve(HERE, '..', '..', 'security/images/allowlist.yaml'), 'utf8');
  for (const text of [ALLOW, real, `${HEADER}${entry(OLD, "it''s")}\n`]) {
    assert.deepEqual(readEntries(text).map((e) => [e.image, e.id]), loadAllowlist(text).map((e) => [e.image, e.id]));
  }
});

test('a list it cannot read line by line is refused, never half-edited', () => {
  for (const bad of [
    `${HEADER}- id: 'CVE-1'\n  image: 'node:26@${OLD}'\n`, // image not first
    `${HEADER}- {image: 'node:26@${OLD}', id: 'CVE-1'}\n`, // flow style
    `${HEADER}- image: "node:26\\u0040${OLD}"\n  id: 'CVE-1'\n`, // a double-quoted escape
  ]) {
    assert.throws(() => dischargeAllowlist({ allowlistText: bad, files: [dockerfile(NEW)] }), /cannot read/, bad);
  }
});

test('it scans the same files as image-scan: Dockerfiles, compose files and workflows', () => {
  assert.deepEqual(TREE_PATTERNS.map(String), [DOCKERFILE, COMPOSE, WORKFLOW].map(String));
});

test('main rewrites the allowlist in place, names what it removed, and exits 0; a second run changes nothing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'discharge-'));
  mkdirSync(join(root, 'security/images'), { recursive: true });
  writeFileSync(join(root, 'security/images/allowlist.yaml'), ALLOW);
  const out = [];
  const collect = () => [dockerfile(NEW), COMPOSE_FILE];
  assert.equal(await main([], { root, collect, log: (l) => out.push(l) }), 0);
  assert.match(out.join('\n'), /removed .*CVE-2026-139281/);
  const after = readFileSync(join(root, 'security/images/allowlist.yaml'), 'utf8');
  assert.deepEqual(loadAllowlist(after).map((e) => e.id), ['CVE-2026-1']);
  assert.equal(await main([], { root, collect, log: (l) => out.push(l) }), 0);
  assert.equal(readFileSync(join(root, 'security/images/allowlist.yaml'), 'utf8'), after);
});

test('main exits 2 and leaves the file alone when it cannot read it; an unknown argument is exit 2', async () => {
  const root = mkdtempSync(join(tmpdir(), 'discharge-'));
  mkdirSync(join(root, 'security/images'), { recursive: true });
  const bad = `- {image: 'node:26@${OLD}', id: 'CVE-1'}\n`;
  writeFileSync(join(root, 'security/images/allowlist.yaml'), bad);
  assert.equal(await main([], { root, collect: () => [dockerfile(NEW)], log: () => {}, error: () => {} }), 2);
  assert.equal(readFileSync(join(root, 'security/images/allowlist.yaml'), 'utf8'), bad);
  assert.equal(await main(['--nope'], { root, collect: () => [], log: () => {}, error: () => {} }), 2);
});

test('the script and its library import Node built-ins and repository files only (Renovate\'s clone has no node_modules)', () => {
  for (const f of ['../discharge-allowlist.mjs', '../lib/allowlist-discharge.mjs']) {
    const src = readFileSync(resolve(HERE, f), 'utf8');
    for (const [, spec] of src.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)) {
      assert.ok(spec.startsWith('node:') || spec.startsWith('./') || spec.startsWith('../'), `${f} imports "${spec}"`);
    }
  }
});
