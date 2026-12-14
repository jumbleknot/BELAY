#!/usr/bin/env node
// Feature 026: the dependency batch helpers (contracts/dependency-batch-cli.md), ported from MCM:scripts/dependency-batch.mjs.
// The controller (scripts/dependency-automerge.mjs) imports these same functions, so a person or agent at the CLI
// and the scheduled pass share one implementation (FR-034).
//
// Usage:
//   node scripts/dependency-batch.mjs select-waiting [--section <name>]... [--branch <renovate/...>]... [--dry-run]
//   node scripts/dependency-batch.mjs merge-when-green <pr> [--timeout <seconds>] [--any-author] [--dry-run]
//   node scripts/dependency-batch.mjs wait-for-main (--sha <sha40> | --pr <n>) [--timeout <seconds>]
//
// Tokens come from the environment and never appear in argv or output: DEP_AUTOMERGE_TOKEN (the controller's), else
// FORGE_TOKEN for reads and the operator's git credential (forge-credential.mjs) for a write.
//
// Exit codes, as in ci-status.mjs (AGENTS.md teaches agents to branch on them): 0 achieved · 1 failed · 2 usage or
// authentication · 3 still waiting. This deviates from MCM (3 auth, 4 timeout); the contract records the mapping.
// Node built-ins and repository files only: the controller's workflow runs no `pnpm install`.

import { checkSha } from './ci-status.mjs';
import { ArgvError, partitionArgsWithValues, wantsHelp } from './lib/argv-contract.mjs';
import { isMain } from './lib/is-main.mjs';
import { NON_BOT_WORK } from './lib/automerge-ledger.mjs';
import { eligibility, loadPolicy } from './lib/automerge-policy.mjs';
import { findBoxes, tickCheckbox } from './lib/renovate-dashboard.mjs';
import { forgeWriteToken } from './lib/forge-credential.mjs';

export const EXIT_CODES = Object.freeze({ merged: 0, 'already-merged': 0, ticked: 0, 'nothing-to-tick': 0, passed: 0, 'nothing-merged': 1, failed: 1, usage: 2, auth: 2, timeout: 3 });

/** CLI section names → the dashboard headings. Pending Approval is deliberately absent: approving is a person's (FR-021). */
export const SECTION_FLAGS = Object.freeze({
  'rate-limited': 'Rate-Limited',
  'awaiting-schedule': 'Awaiting Schedule',
  'pending-status-checks': 'Pending Status Checks',
  'open-rebase': 'Open',
});
export const DEFAULT_SECTIONS = Object.freeze(['rate-limited', 'awaiting-schedule']);
const DEFAULT_TIMEOUT_SECONDS = 1800;

export const USAGE = `Usage:
  node scripts/dependency-batch.mjs select-waiting [--section <name>]... [--branch <renovate/...>]... [--dry-run]
  node scripts/dependency-batch.mjs merge-when-green <pr> [--timeout <seconds>] [--any-author] [--dry-run]
  node scripts/dependency-batch.mjs wait-for-main (--sha <sha40> | --pr <n>) [--timeout <seconds>]
  node scripts/dependency-batch.mjs --help | -h

--section is one of: ${Object.keys(SECTION_FLAGS).join(', ')} (default: ${DEFAULT_SECTIONS.join(', ')}).
--timeout defaults to ${DEFAULT_TIMEOUT_SECONDS}; polling is every CI_STATUS_POLL_SECONDS (30).
--any-author skips the eligibility check, for hand use only; the controller never passes it.
Exit codes: 0 achieved · 1 failed · 2 usage or authentication · 3 still waiting. The last line is outcome=<word> reason=<text>.`;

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

/**
 * Tick the dashboard's waiting boxes (contracts/dependency-batch-cli.md): one live re-read and one-character edit per
 * box, through lib/renovate-dashboard.mjs's tick rule. Never Pending Approval; never a branch whose PR carries
 * automerge/non-bot-work (a tick regenerates the branch). A box already ticked counts as achieved, so a re-run after an
 * interruption writes nothing twice. A dry run writes nothing and never reports achieved.
 *
 * io: readBody() · writeBody(body) · [openPrs()]
 */
export async function selectWaiting({ sections = [], branches = [], dryRun = false }, io) {
  const names = sections.length ? sections : DEFAULT_SECTIONS;
  const wanted = names.map((n) => SECTION_FLAGS[n]);
  if (wanted.includes(undefined)) return result('usage', `--section is one of ${Object.keys(SECTION_FLAGS).join(', ')}`);
  const boxes = findBoxes(await io.readBody()).filter((b) => wanted.includes(b.section) && (!branches.length || branches.includes(b.branch)));
  const held = new Set((io.openPrs ? await io.openPrs() : [])
    .filter((p) => (p.labels ?? []).some((l) => (l?.name ?? l) === NON_BOT_WORK)).map((p) => p.head?.ref));
  const lines = [];
  const failed = [];
  for (const b of branches) {
    if (!boxes.some((x) => x.branch === b)) { lines.push(`no box for ${b} in ${names.join(', ')}`); failed.push(b); }
  }
  let ticked = 0;
  let would = 0;
  for (const b of boxes) {
    if (held.has(b.branch)) {
      lines.push(`skipped ${b.branch}: its PR carries non-bot work (${NON_BOT_WORK}); a tick would drop a person's commit`);
      if (branches.includes(b.branch)) failed.push(b.branch);
      continue;
    }
    if (b.checked) { lines.push(`already ticked ${b.marker}`); continue; }
    if (dryRun) { would += 1; lines.push(`would tick ${b.marker}  [${b.section}]`); continue; }
    const r = await tickCheckbox(io, b.branch, { key: b.key });
    if (r.status === 'ticked') { ticked += 1; lines.push(`ticked ${r.marker}`); } else if (r.status === 'already-ticked') lines.push(`already ticked ${b.marker}`);
    else { lines.push(`skipped ${b.branch}: ${r.status}`); failed.push(b.branch); }
  }
  if (failed.length) return result('failed', `not ticked: ${failed.join(', ')}${ticked ? `; ${ticked} other box(es) ticked` : ''}`, { lines });
  if (dryRun) return result('failed', `dry run: nothing ticked (${would} box(es) would be)`, { lines });
  if (ticked) return result('ticked', `${ticked} box(es) ticked`, { lines });
  return result('nothing-to-tick', 'every matching box is already ticked, or none is waiting', { lines });
}

/**
 * Wait for the guardrails push run on `sha` (or on PR `pr`'s merge commit) to conclude. A cancelled run (a later push
 * cancels it) is judged on main's newest head, which descends from it (research R7). With timeoutSeconds 0 it judges
 * once: the controller's stop rule uses it that way, so the rule has one implementation (FR-034).
 *
 * io: commitStatuses(sha) · [commitRuns(sha)] · mainHead() · [getPr(n)] · [now()] · [sleep(ms)]
 * @returns {Promise<{outcome, reason, code, judged?, verdict?}>}
 */
export async function waitForMain({ sha = null, pr = null, requiredGlobs, timeoutSeconds = 0, pollSeconds = 30 }, io) {
  let target = sha;
  if (pr != null) {
    const p = await io.getPr(pr);
    if (!p) return result('failed', `PR #${pr} not found`);
    if (!p.merged || !p.merge_commit_sha) return result('failed', `PR #${pr} is not merged, so no run on main follows it`);
    target = p.merge_commit_sha;
  }
  const now = io.now ?? (() => Date.now());
  const sleep = io.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const deadline = now() + timeoutSeconds * 1000;
  for (;;) {
    let judged = target;
    let v = await verdictFor(target, 'push', requiredGlobs, io);
    if (v.code === 3 && v.cancelled.length) {
      const head = await io.mainHead();
      if (head && head !== target) {
        judged = head;
        v = await verdictFor(head, 'push', requiredGlobs, io);
      }
    }
    const via = judged !== target ? ` (the run on ${short(target)} was cancelled; judged on main's head ${short(judged)}, which descends from it)` : '';
    if (v.code === 0) return result('passed', `the push run on ${short(judged)} passed${via}`, { judged, verdict: v });
    if (v.code === 1) return result('failed', `a required check failed on main at ${short(judged)}: ${v.blocking.map((c) => c.context).join(', ')}${via}`, { judged, verdict: v });
    if (now() >= deadline) return result('timeout', `the push run on ${short(judged)} has not concluded${via}`, { judged, verdict: v });
    await sleep(Math.min(pollSeconds * 1000, Math.max(deadline - now(), 0)));
  }
}

// ── the CLI ──────────────────────────────────────────────────────────────────────────────────────────

/** A missing or refused credential: exit 2, outcome auth. */
export class AuthError extends Error {}

const usageError = (msg) => new ArgvError(`${msg}\n\n${USAGE}`);

function timeoutOf(values) {
  if (!values.has('--timeout')) return DEFAULT_TIMEOUT_SECONDS;
  const t = values.get('--timeout');
  if (!/^\d+$/.test(t)) throw usageError(`--timeout must be a whole number of seconds, got ${JSON.stringify(t)}`);
  return Number(t);
}

function prOf(v, flag) {
  if (!/^[1-9]\d*$/.test(v ?? '')) throw usageError(`${flag} must be a PR number, got ${JSON.stringify(v ?? '')}`);
  return Number(v);
}

/** argv → a command object. Throws ArgvError before anything is done. */
export function resolveCommand(argv) {
  const args = (argv ?? []).filter((a) => a !== '');
  if (wantsHelp(args)) return { command: 'help' };
  if (!args.length) throw usageError('a command is required');
  const [sub, ...rest] = args;
  const parse = (spec) => partitionArgsWithValues(rest, { usage: USAGE, ...spec });
  if (sub === 'select-waiting') {
    const p = parse({ accepted: ['--dry-run'], withValues: ['--section', '--branch'], repeatable: ['--section', '--branch'] });
    const sections = p.values.get('--section') ?? [];
    for (const n of sections) if (!Object.hasOwn(SECTION_FLAGS, n)) throw usageError(`--section ${n} is not one of ${Object.keys(SECTION_FLAGS).join(', ')}`);
    const branches = p.values.get('--branch') ?? [];
    for (const b of branches) if (!/^renovate\/[A-Za-z0-9._/-]+$/.test(b)) throw usageError(`--branch ${b} is not a renovate/ branch`);
    return { command: 'select-waiting', sections, branches, dryRun: p.flags.has('--dry-run'), writes: !p.flags.has('--dry-run') };
  }
  if (sub === 'merge-when-green') {
    const p = parse({ accepted: ['--dry-run', '--any-author'], withValues: ['--timeout'], maxPositionals: 1 });
    return { command: 'merge-when-green', pr: prOf(p.positionals[0], '<pr>'), timeoutSeconds: timeoutOf(p.values), dryRun: p.flags.has('--dry-run'), anyAuthor: p.flags.has('--any-author'), writes: !p.flags.has('--dry-run') };
  }
  if (sub === 'wait-for-main') {
    const p = parse({ withValues: ['--sha', '--pr', '--timeout'] });
    const s = p.values.get('--sha');
    const n = p.values.get('--pr');
    if ((s === undefined) === (n === undefined)) throw usageError('wait-for-main takes exactly one of --sha or --pr');
    if (s !== undefined && !/^[0-9a-f]{40}$/.test(s)) throw usageError(`--sha must be a full 40-hex sha, got ${JSON.stringify(s)}`);
    return { command: 'wait-for-main', sha: s ?? null, pr: n === undefined ? null : prOf(n, '--pr'), timeoutSeconds: timeoutOf(p.values), writes: false };
  }
  throw usageError(`no such command: ${sub}`);
}

/** The one token a command needs, from the environment only. Throws AuthError when it is missing. */
export function resolveToken(cmd, env = process.env, { writeToken = forgeWriteToken } = {}) {
  if (env.DEP_AUTOMERGE_TOKEN) return env.DEP_AUTOMERGE_TOKEN;
  if (cmd.writes) {
    try {
      return writeToken();
    } catch (err) {
      throw new AuthError(`no write credential: ${err.message}`);
    }
  }
  if (env.FORGE_TOKEN) return env.FORGE_TOKEN;
  throw new AuthError('no read credential: set FORGE_TOKEN (or, in CI, DEP_AUTOMERGE_TOKEN)');
}

/** The forge-backed io: the controller's, so the two paths read the forge the same way. */
async function makeRealIo(token, { env, log }) {
  const { makeControllerIo } = await import('./dependency-automerge.mjs');
  const io = makeControllerIo(token, { env, log });
  const item = loadPolicy().dashboardItem;
  return { ...io, readBody: () => io.readBody(item), writeBody: (body) => io.writeBody(body, item) };
}

async function execute(cmd, io, env) {
  const pollSeconds = Number(env.CI_STATUS_POLL_SECONDS) > 0 ? Number(env.CI_STATUS_POLL_SECONDS) : 30;
  if (cmd.command === 'select-waiting') return selectWaiting(cmd, io);
  const requiredGlobs = await io.requiredGlobs();
  if (cmd.command === 'wait-for-main') return waitForMain({ ...cmd, requiredGlobs, pollSeconds }, io);
  if (!cmd.anyAuthor) {
    const p = await io.getPr(cmd.pr);
    if (p && p.state === 'open') {
      const v = eligibility(p, await io.prFiles(cmd.pr), await io.readPolicy());
      if (!v.eligible) return result('nothing-merged', `PR #${cmd.pr} is not eligible under the policy — ${v.reason}: ${v.detail}`);
    }
  }
  return mergeWhenGreen({ pr: cmd.pr, requiredGlobs, timeoutSeconds: cmd.timeoutSeconds, pollSeconds, dryRun: cmd.dryRun }, io);
}

/** One CLI run. Prints its lines and, last, `outcome=… reason=…`. Returns the exit code. */
export async function run(argv, { env = process.env, log = console.log, makeIo = makeRealIo, writeToken } = {}) {
  const finish = (r) => {
    log(outcomeLine(r));
    return EXIT_CODES[r.outcome];
  };
  let cmd;
  try {
    cmd = resolveCommand(argv);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    log(err.message);
    return finish(result('usage', err.message.split('\n')[0]));
  }
  if (cmd.command === 'help') {
    log(USAGE);
    return 0;
  }
  try {
    const token = resolveToken(cmd, env, writeToken ? { writeToken } : undefined);
    const io = await makeIo(token, { env, log });
    const r = await execute(cmd, io, env);
    for (const l of r.lines ?? []) log(l);
    return finish(r);
  } catch (err) {
    if (err instanceof AuthError) return finish(result('auth', err.message));
    return finish(result('failed', `unexpected error: ${err?.message ?? err}`));
  }
}

if (isMain(import.meta.url)) run(process.argv.slice(2)).then((code) => { process.exitCode = code; });
