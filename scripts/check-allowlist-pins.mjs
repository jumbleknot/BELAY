#!/usr/bin/env node
// Feature 026 (FR-046, research R9): fail when an image-allowlist entry matches no image pinned in the tree.
//
// security/images/allowlist.yaml keys each entry to an image pin, and its own header says "re-key an entry whenever
// its image's pin changes". Until now that was only a signal: check-image-findings.mjs reports an entry UNMATCHED and
// moves on, and the image scan is advisory. So a bot PR that re-pinned a base image could merge and strand the entry.
// Run by scripts:lint (a required check), this makes such a re-pin go red until the entry is deleted or re-keyed, which
// blocks a hand merge too: stricter than FR-046 asks, and weakening nothing (FR-041). A bot re-pin deletes the entry
// itself (scripts/discharge-allowlist.mjs, a post-upgrade task), and the controller merges it only when image-scan's
// sweep passed on the PR (feature 026 amendment, 2026-12-18).
//
// What counts as "pinned in the tree" is image-scan.mjs's own inventory (Dockerfile FROM lines, compose image: keys,
// workflow job and service containers), and what an entry matches is check-image-findings.mjs's own compiled regex.
// Neither is redefined here.
//
// Exit codes: 0 every entry matches a pinned image · 1 a stale entry (named) · 2 usage or an invalid allowlist.

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ArgvError, partitionArgs, wantsHelp } from './lib/argv-contract.mjs';
import { isMain } from './lib/is-main.mjs';
import { ALLOWLIST_PATH, loadAllowlist } from './check-image-findings.mjs';
import { collectTreeFiles, enumerateImages } from './image-scan.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const USAGE = `Usage: node scripts/check-allowlist-pins.mjs [--help]

Fails (exit 1) when an entry in ${ALLOWLIST_PATH} matches no image pinned in the tree, naming the entry's image and id.
Delete the entry, or re-key it to the new pin, in the same PR as the re-pin.`;

/**
 * The allowlist entries whose `image` regex matches no image reference in `files` ({path, content}[]).
 * Every reference counts, whatever image-scan does with it, because the question is "is this pin still in the tree".
 * @returns {{image: string, id: string, index: number}[]}
 */
export function findStaleEntries({ allowlistText, files }) {
  const entries = loadAllowlist(allowlistText);
  const refs = enumerateImages(files, { builtImages: [] }).map((r) => r.ref);
  return entries.filter((e) => !refs.some((ref) => e.imageRe.test(ref))).map((e) => ({ image: e.image, id: e.id, index: e.index }));
}

export async function main(argv, { root = REPO_ROOT, allowlistText, collect = () => collectTreeFiles(root), log = console.log, error = console.error } = {}) {
  try {
    if (wantsHelp(argv ?? [])) {
      log(USAGE);
      return 0;
    }
    partitionArgs(argv ?? [], { accepted: [], usage: USAGE });
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    error(err.message);
    return 2;
  }
  let stale;
  try {
    stale = findStaleEntries({ allowlistText: allowlistText ?? readFileSync(resolve(root, ALLOWLIST_PATH), 'utf8'), files: collect() });
  } catch (err) {
    error(`✗ ${ALLOWLIST_PATH}: ${err.message}`);
    return 2;
  }
  if (stale.length) {
    error(`✗ ${stale.length} image-allowlist entr${stale.length === 1 ? 'y matches' : 'ies match'} no image pinned in the tree (FR-046):`);
    for (const s of stale) error(`  - entry ${s.index}: image '${s.image}', id '${s.id}'`);
    error('  The pin it was keyed to has changed. Delete the entry, or re-key it to the new pin, in the same PR.');
    return 1;
  }
  log(`✓ every ${ALLOWLIST_PATH} entry matches an image pinned in the tree`);
  return 0;
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
