#!/usr/bin/env node
// contract-manifest.mjs: generate or check contract/library-files.json (feature 022; data-model.md LibraryList), the
// fingerprints of the proposal-contract files an adopting repository copies from BELAY. check_setup compares a
// target's copies with it; tests/unit/contract-manifest.test.mjs fails when it no longer matches BELAY's copies.
//
//   node mcp-servers/pdlc/scripts/contract-manifest.mjs --write   regenerate the list after changing a listed file
//   node mcp-servers/pdlc/scripts/contract-manifest.mjs --check   exit 1 when the list is stale
//
// To add a file adopters must copy, add it to CONTRACT_FILES, regenerate, and name it in docs/runbooks/pdlc.md.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprint } from '../src/contract-files.mjs';

export { fingerprint };
export const LIST_PATH = 'mcp-servers/pdlc/contract/library-files.json';
export const CONTRACT_FILES = Object.freeze([
  'scripts/lib/stage-trailer.mjs',
  'scripts/lib/proposal-marker.mjs',
  'scripts/lib/collect-test-results.mjs',
  'scripts/lib/spec-for-branch.mjs',
  'scripts/lib/proposal-stage.mjs',
  'scripts/lib/proposal-test-count.mjs',
  'scripts/__tests__/fixtures/stage-trailer/read.json',
  'scripts/__tests__/fixtures/stage-trailer/render.json',
  'scripts/__tests__/fixtures/stage-trailer/transitions.json',
]);

/** The list as it should be, from the files under `root` (the repository root). */
export function computeManifest(root) {
  return { files: [...CONTRACT_FILES].sort().map((path) => ({ path, sha256: fingerprint(readFileSync(join(root, path), 'utf8')) })) };
}

/** A failure message naming the files whose fingerprint changed (or that were added or removed). */
export function describeStale(committed, now) {
  const was = new Map((committed?.files ?? []).map((f) => [f.path, f.sha256]));
  const is = new Map(now.files.map((f) => [f.path, f.sha256]));
  const changed = [...new Set([...was.keys(), ...is.keys()])].filter((p) => was.get(p) !== is.get(p)).sort();
  return `${LIST_PATH} is stale for: ${changed.join(', ') || '(order only)'}. Adopters would be compared with an old master. `
    + 'Regenerate it with: node mcp-servers/pdlc/scripts/contract-manifest.mjs --write';
}

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mode = process.argv[2];
  const now = computeManifest(ROOT);
  const text = `${JSON.stringify(now, null, 2)}\n`;
  if (mode === '--write') { writeFileSync(join(ROOT, LIST_PATH), text); console.log(`wrote ${LIST_PATH} (${now.files.length} files)`); }
  else if (mode === '--check') {
    let committed = null;
    try { committed = JSON.parse(readFileSync(join(ROOT, LIST_PATH), 'utf8')); } catch { /* missing */ }
    if (JSON.stringify(committed) === JSON.stringify(now)) console.log(`${LIST_PATH} is in step (${now.files.length} files)`);
    else { console.error(describeStale(committed, now)); process.exitCode = 1; }
  } else { console.error('Usage: node mcp-servers/pdlc/scripts/contract-manifest.mjs --write | --check'); process.exitCode = 2; }
}
