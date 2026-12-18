#!/usr/bin/env node
// Delete the image-allowlist entries keyed to a pin no longer in the tree (feature 026 amendment, 2026-12-18).
// Run by the dependency bot as a post-upgrade task on every Docker update (renovate.json, rule C8), so a base-image
// re-pin carries its own allowlist cleanup. The rule and its safety argument are in lib/allowlist-discharge.mjs.
//
// Node built-ins only: Renovate runs this in its own clone, where there is no node_modules.
// Exit codes: 0 done (whether or not anything was deleted) · 2 usage, or an allowlist it cannot read (left unchanged).

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './lib/is-main.mjs';
import { ALLOWLIST_PATH, TREE_PATTERNS, dischargeAllowlist } from './lib/allowlist-discharge.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const USAGE = `Usage: node scripts/discharge-allowlist.mjs [--help]

Deletes each entry in ${ALLOWLIST_PATH} whose image matches nothing in the tree's Dockerfiles, compose files and
workflows: the pin it was keyed to has gone. Run as the dependency bot's post-upgrade task on a Docker update.`;

/** The tracked files image-scan inventories, read from `root` (git ls-files, as image-scan.mjs does). */
export function collectFiles(root) {
  const r = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ls-files failed: ${(r.stderr || '').slice(-300)}`);
  return (r.stdout || '').split('\0').filter(Boolean)
    .filter((p) => !p.startsWith('scripts/__tests__/') && TREE_PATTERNS.some((re) => re.test(p)))
    .map((path) => ({ path, content: readFileSync(resolve(root, path), 'utf8') }));
}

export async function main(argv, { root = REPO_ROOT, collect = () => collectFiles(root), log = console.log, error = console.error } = {}) {
  const args = argv ?? [];
  if (args.includes('--help') || args.includes('-h')) {
    log(USAGE);
    return 0;
  }
  if (args.length) {
    error(`unknown argument: ${args[0]}\n${USAGE}`);
    return 2;
  }
  const file = resolve(root, ALLOWLIST_PATH);
  let r;
  try {
    r = dischargeAllowlist({ allowlistText: readFileSync(file, 'utf8'), files: collect() });
  } catch (err) {
    error(`✗ ${ALLOWLIST_PATH}: ${err.message} — left unchanged`);
    return 2;
  }
  if (!r.removed.length) {
    log(`✓ every ${ALLOWLIST_PATH} entry still matches a pinned image; nothing removed`);
    return 0;
  }
  writeFileSync(file, r.text);
  for (const e of r.removed) log(`removed ${e.id} (image '${e.image}'): its pin is no longer in the tree`);
  return 0;
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
