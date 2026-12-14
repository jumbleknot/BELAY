#!/usr/bin/env node
// Feature 026: the dependency batch helpers (contracts/dependency-batch-cli.md), ported from MCM:scripts/dependency-batch.mjs.
// The controller (scripts/dependency-automerge.mjs) imports these same functions, so a person or agent at the CLI
// and the scheduled pass share one implementation (FR-034).
//
// This file carries `mergeWhenGreen` (T024). `selectWaiting`, `waitForMain` and the CLI arrive with Story 9 (T078).
//
// Exit codes, as in ci-status.mjs (AGENTS.md teaches agents to branch on them): 0 achieved · 1 failed · 2 usage or
// authentication · 3 still waiting. This deviates from MCM (3 auth, 4 timeout); the contract records the mapping.
// Node built-ins and repository files only: the controller's workflow runs no `pnpm install`.

import { checkSha } from './ci-status.mjs';

export const EXIT_CODES = Object.freeze({ merged: 0, 'already-merged': 0, ticked: 0, 'nothing-to-tick': 0, passed: 0, 'nothing-merged': 1, failed: 1, usage: 2, auth: 2, timeout: 3 });

const short = (s) => String(s ?? '').slice(0, 12);
const result = (outcome, reason, extra = {}) => ({ outcome, reason, code: EXIT_CODES[outcome], ...extra });

/** The machine-readable last line every helper run ends with. */
export const outcomeLine = (r) => `outcome=${r.outcome} reason=${String(r.reason).replace(/\s+/g, ' ').trim()}`;

/** The event-scoped verdict of one sha, read through `io`. */
export async function verdictFor(sha, event, requiredGlobs, io) {
  const statuses = await io.commitStatuses(sha);
  const runs = io.commitRuns ? await io.commitRuns(sha) : [];
  return checkSha({ sha, event, statuses, runs, requiredGlobs });
}

/**
 * Merge one PR once its head's required pull_request checks are all green (contracts/dependency-batch-cli.md).
 * Steps: read the head; require checkSha code 0 for `pull_request`; re-read the PR; merge with --expect-head and
 * branch deletion through forge-pr.mjs's merge checks (`io.merge`). A head that moved is never chased.
 *
 * `requiredGlobs` is branch protection's required set, read by the caller with a token that can read it. The built-in
 * fallback list is never used for a merge decision (research R6).
 *
 * io: getPr(n) · commitStatuses(sha) · [commitRuns(sha)] · merge({pr, expectHead}) → {mergeCommit} · [now()] · [sleep(ms)]
 * @returns {Promise<{outcome: string, reason: string, code: number, mergeCommit?: string}>}
 */
export async function mergeWhenGreen({ pr, expectHead = null, requiredGlobs, timeoutSeconds = 0, pollSeconds = 30, dryRun = false }, io) {
  const p = await io.getPr(pr);
  if (!p) return result('nothing-merged', `PR #${pr} not found`);
  if (p.merged) {
    if (expectHead && p.head?.sha !== expectHead) return result('nothing-merged', `PR #${pr} was merged at ${short(p.head?.sha)}, not ${short(expectHead)}`);
    return result('already-merged', `already merged ${p.merge_commit_sha}`, { mergeCommit: p.merge_commit_sha });
  }
  if (p.state !== 'open') return result('nothing-merged', `PR #${pr} is ${p.state}`);
  if (p.draft) return result('nothing-merged', `PR #${pr} is a draft`);
  const head = p.head?.sha;
  if (expectHead && head !== expectHead) return result('nothing-merged', `head moved (${short(expectHead)} → ${short(head)}); the new commit is not chased`);

  const now = io.now ?? (() => Date.now());
  const sleep = io.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const deadline = now() + timeoutSeconds * 1000;
  for (;;) {
    const v = await verdictFor(head, 'pull_request', requiredGlobs, io);
    if (v.code === 0) break;
    if (v.code === 1) return result('failed', `a required check failed on ${short(head)}: ${v.blocking.map((c) => c.context).join(', ')}`);
    if (now() >= deadline) {
      const why = [...v.missing.map((m) => `${m} missing`), ...v.waiting.map((c) => `${c.context} pending`), ...v.skipped.map((c) => `${c.context} skipped`), ...v.cancelled.map((c) => `${c.context} cancelled`)];
      return result('timeout', `no green verdict for ${short(head)}${why.length ? ` (${why.join(', ')})` : ''}; nothing merged`);
    }
    await sleep(Math.min(pollSeconds * 1000, Math.max(deadline - now(), 0)));
  }

  const again = await io.getPr(pr);
  if (again?.merged && again.head?.sha === head) return result('already-merged', `already merged ${again.merge_commit_sha}`, { mergeCommit: again.merge_commit_sha });
  if (!again || again.head?.sha !== head) return result('nothing-merged', `head moved (${short(head)} → ${short(again?.head?.sha)}); the new commit is not chased`);
  if (again.mergeable === false) return result('nothing-merged', `the forge reports PR #${pr} as not mergeable (a conflict, or protection unsatisfied)`);
  if (dryRun) return result('nothing-merged', `dry run: ${short(head)} is green and would be merged`);
  try {
    const { mergeCommit } = await io.merge({ pr, expectHead: head });
    return result('merged', `merged ${mergeCommit} (PR #${pr} at ${short(head)})`, { mergeCommit });
  } catch (err) {
    return result('nothing-merged', err.message);
  }
}
