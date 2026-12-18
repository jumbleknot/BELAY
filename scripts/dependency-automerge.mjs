#!/usr/bin/env node
// Feature 026: the dependency auto-merge controller, the ONLY automatic merger of dependency PRs (ADR-0009, FR-001,
// FR-005). Run every 30 minutes by .forgejo/workflows/dependency-automerge.yml. A scheduled workflow always runs the
// copy on the default branch, so no PR can change the code that judges it (research R1). Ported from
// MCM:scripts/dependency-automerge.mjs (features 117, 118); BELAY judges main's own guardrails run, not a deploy.
//
// A pass runs in this order (contracts/workflows.md), and any read failure exits 1 having merged nothing:
//   1. load and validate the policy (.forgejo/dependency-automerge-policy.json);
//   2. read the ledger issue, trusting records from policy accounts.automerge only;
//   3. back-fill missing `merged` records                       (Story 2, T034)
//   4. settle `main-run` for the last merge; apply the stop rule  (Story 2, T034)
//   5. reconcile the automerge/non-bot-work labels               (Story 7)
//   6. recover: retry, rebase, re-request                        (Story 5)
//   7. merge at most ONE PR: the first green eligible one by policy order, when the state is `running`.
//
// Never: merge a red, pending, skipped or missing required check; a major; a PR not opened by the entry's account;
// a PR touching a neverAutomerge path or a path outside the policy's path rules; two PRs in one pass. It never edits
// renovate.json, the policy or an allowlist, and never closes a PR.
//
// WRITES NEED --apply. With neither flag, or with --dry-run, the pass reads everything, prints each bot PR's verdict
// and what it would do, and writes nothing. The token comes from the environment (DEP_AUTOMERGE_TOKEN), never argv.
//
// Exit codes: 0 normal (nothing to do, waiting, paused, off, or one act done) · 1 invalid policy, a read failure, a
// failed merge or a stop · 2 usage or a missing token.

import { ArgvError, partitionArgs, wantsHelp } from './lib/argv-contract.mjs';
import { isMain } from './lib/is-main.mjs';
import { parseOrigin, readOrigin } from './lib/forge-credential.mjs';
import { parseRequiredGlobs } from './ci-status.mjs';
import { cmdDispatch, cmdMerge, forgeClient } from './forge-pr.mjs';
import * as ledger from './lib/automerge-ledger.mjs';
import { eligibility, loadPolicy, loadSchema, orderIndex, parseUnifiedDiff, parseUpdateRows, policyProblems, preCheck, requiredGlobsFor, updatesHash } from './lib/automerge-policy.mjs';
import { mergeWhenGreen, verdictFor, waitForMain } from './dependency-batch.mjs';
import { recover } from './lib/automerge-recovery.mjs';
import { reconcileLabel } from './lib/non-bot-work.mjs';

export const ACCEPTED_FLAGS = ['--apply', '--dry-run', '--selftest'];
export const USAGE = `Usage:
  node scripts/dependency-automerge.mjs [--dry-run]     # read everything, print the decisions, write nothing
  node scripts/dependency-automerge.mjs --apply         # one live pass: may merge one PR and post ledger records
  node scripts/dependency-automerge.mjs --selftest      # one refused and one merged decision, in memory
  node scripts/dependency-automerge.mjs --help

Needs DEP_AUTOMERGE_TOKEN in the environment (never on the command line).
Exit codes: 0 normal · 1 invalid policy, read failure, failed merge or stop · 2 usage or missing token.`;

export function resolveCommand(argv) {
  const args = (argv ?? []).filter((a) => a !== '');
  if (wantsHelp(args)) return { command: 'help' };
  const { flags } = partitionArgs(args, { accepted: ACCEPTED_FLAGS, usage: USAGE });
  if (flags.has('--apply') && flags.has('--dry-run')) throw new ArgvError(`--apply and --dry-run contradict each other\n\n${USAGE}`);
  if (flags.has('--selftest')) return { command: 'selftest' };
  return { command: 'pass', dryRun: !flags.has('--apply') };
}

const short = (s) => String(s ?? '').slice(0, 12);
const isLockFile = (j) => j.v.entry.updateTypes.includes('lockFileMaintenance');

/** A PR's update set, as the ledger keys it: the hash of its update table's rows. */
export const updatesFor = (p) => updatesHash(parseUpdateRows(p.body) ?? []);

/** The non-required advisory status on a commit (research R13): its latest state, or null when none is posted. */
const ADVISORY_CONTEXT = 'dependency-advisories';
async function advisoryState(io, sha) {
  const all = (await io.commitStatuses(sha)).filter((x) => x.context === ADVISORY_CONTEXT);
  all.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  return all[0]?.status ?? all[0]?.state ?? null;
}

/**
 * "Mergeable" is not "green". The stop rule reads only the required checks; the forge's red/green mark is every
 * context on the commit. A main-run record states both, so "passed" is never read as "main is green" while an optional
 * context (the dev container build, the image sweep) is red on the same commit. An optional failure never stops
 * merging: it is reported, not acted on.
 */
function combinedOf(outcome, v) {
  const names = (list) => (list ?? []).map((c) => c.context).join(', ');
  if (outcome === 'failed') return { combined: 'failure', note: `a required check failed (${names(v?.blocking)}), so main is not green` };
  if (v?.advisory?.length) return { combined: 'failure', note: `required checks passed, but main is not green — optional checks failed: ${names(v.advisory)}` };
  if (v?.advisoryWaiting?.length) return { combined: 'pending', note: `required checks passed; main is not green yet — optional checks still running: ${names(v.advisoryWaiting)}` };
  return { combined: 'success', note: 'required checks passed and main is green' };
}

// ── merging state (data-model.md "Merging state") ─────────────────────────────────────────────────────

const CONCLUDED = new Set(['passed', 'failed']);

/** The merges whose main run has not concluded yet, oldest first. A `cancelled` outcome is never recorded. */
const unsettled = (records) => records.filter((r) => r.kind === 'merged' && r.merge && !records.some((m) => m.kind === 'main-run' && m.merge === r.merge && CONCLUDED.has(m.outcome)));

/**
 * The merging state, by precedence: off, paused, stopped, waiting, running. Labels on the ledger issue carry
 * paused and stopped; waiting is derived from the trusted records (a merge whose main run has not concluded).
 */
export function deriveState({ issue, labels, records }) {
  if (!issue || issue.state !== 'open') return 'off';
  if (labels.has(ledger.PAUSED)) return 'paused';
  if (labels.has(ledger.STOPPED)) return 'stopped';
  if (unsettled(records).length) return 'waiting';
  return 'running';
}

const STATE_REASON = {
  paused: ['label', `the ledger issue carries ${ledger.PAUSED}; a person removes it to resume`],
  stopped: ['main-failed', `main failed after an automatic merge (${ledger.STOPPED}); merging resumes when a run on main passes`],
  waiting: ['main-run-pending', 'the run on main after the last automatic merge has not concluded'],
  running: ['resumed', 'merging has resumed'],
};

/** Post one `skipped` record per change of state. Running is recorded only as a change back from another state. */
async function recordState(ctx, state) {
  const last = [...ctx.records].reverse().find((r) => r.kind === 'skipped');
  if (state === 'running' && (!last || last.state === 'running')) return;
  const [reason, why] = STATE_REASON[state];
  await ctx.skipped(state, reason, `Automatic merging is ${state}: ${why}.`);
}

/** Branch protection's required set, read once per pass. Unreadable records one skip and ends the pass (R6). */
async function requiredGlobsOnce(ctx) {
  if (ctx.requiredGlobs) return ctx.requiredGlobs;
  try {
    ctx.requiredGlobs = await ctx.io.requiredGlobs();
    return ctx.requiredGlobs;
  } catch (err) {
    ctx.log(`branch protection unreadable (${err.message}): nothing judged or merged. The built-in context list is never used for a merge decision.`);
    await ctx.skipped('running', 'protection-unreadable', `Nothing merged: branch protection could not be read with the merging token (${err.message}).`);
    return null;
  }
}

/** The link to the guardrails push run on `sha`, or this pass's own run when none can be found. */
async function guardrailsRunUrl(io, sha) {
  try {
    const runs = io.commitRuns ? await io.commitRuns(sha) : [];
    const r = runs.find((x) => x.workflow_id === 'guardrails.yml' && (x.trigger_event ?? x.event) === 'push');
    if (r?.html_url) return r.html_url;
  } catch {
    // a missing link never blocks a verdict
  }
  return io.runUrl ?? 'local';
}

/**
 * Steps 3–6. Each returns `{stop: true, code}` to end the pass, or nothing to go on. Recovery and non-bot work are
 * filled by later stories.
 */
export const STEPS = {
  /**
   * Step 3 (FR-032, research R5): a PR the merging account merged with no `merged` record gets one, idempotently by
   * (pr, head). If the back-fill fails, a `missing-record` is attempted and the pass merges nothing (exit 1). The merge
   * itself is never repeated: the forge refuses a second merge, and the ledger's (pr, head) key is checked first.
   */
  async backfill(ctx) {
    const { io, records, policy, log } = ctx;
    if (!io.mergedPrs) return undefined;
    const mine = (await io.mergedPrs()).filter((p) => p.merged && p.merged_by?.login === policy.accounts.automerge && p.merge_commit_sha);
    for (const p of mine) {
      if (ledger.hasRecord(records, 'merged', { pr: p.number, head: p.head?.sha })) continue;
      const fields = { pr: p.number, branch: p.head?.ref ?? 'unknown', head: p.head?.sha, updates: updatesFor(p), merge: p.merge_commit_sha, run: io.runUrl ?? 'local' };
      try {
        await ctx.record('merged', fields, `Back-filled: #${p.number} was merged by ${policy.accounts.automerge} at ${short(p.merge_commit_sha)}, and its record had not been written.`);
        log(`#${p.number}: back-filled its merged record`);
      } catch (err) {
        log(`#${p.number}: the merged record could not be back-filled (${err.message}); merging halts`);
        try {
          await ctx.record('missing-record', { pr: p.number, merge: p.merge_commit_sha });
        } catch (err2) {
          log(`the missing-record record could not be written either (${err2.message})`);
        }
        return { stop: true, code: 1 };
      }
    }
    return undefined;
  },

  /**
   * Step 4 (FR-008, FR-009, research R7): judge main's guardrails push run on each unsettled merge commit. Passed or
   * failed is recorded as `main-run`; failed sets automerge/stopped and ends the pass (exit 1); pending waits. A
   * cancelled run (a later push to main cancels it) is judged on main's current head, which descends from the merge.
   * While stopped, a passing run on main's head clears the label.
   */
  async settleMainRun(ctx) {
    const { io, records, labels, log } = ctx;
    const todo = unsettled(records);
    if (!todo.length && !labels.has(ledger.STOPPED)) return undefined;
    const globs = await requiredGlobsOnce(ctx);
    if (!globs) return { stop: true, code: 1 };
    for (const m of todo) {
      // One judgement, no waiting: the batch helper's wait-for-main, so the stop rule and the CLI agree (FR-034).
      const w = await waitForMain({ sha: m.merge, requiredGlobs: globs, timeoutSeconds: 0 }, io);
      const judged = w.judged;
      const v = w.verdict;
      if (judged !== m.merge) log(`the run on ${short(m.merge)} was cancelled; judging main's head ${short(judged)}, which descends from it`);
      if (w.outcome === 'timeout') {
        log(`#${m.pr}: the run on main after its merge (${short(judged)}) has not concluded — waiting`);
        return undefined;
      }
      const outcome = w.outcome;
      const { combined, note } = combinedOf(outcome, v);
      await ctx.record('main-run', { merge: m.merge, outcome, combined, run: await guardrailsRunUrl(io, judged) },
        `The run on main after the automatic merge of #${m.pr} (${short(m.merge)}${judged !== m.merge ? `, judged on ${short(judged)}` : ''}) ${outcome}: ${note}.`);
      if (outcome === 'failed') {
        if (!labels.has(ledger.STOPPED)) await ctx.label('add', ledger.STOPPED);
        log(`main FAILED after the automatic merge of #${m.pr}: ${v.blocking.map((c) => c.context).join(', ')}. Set ${ledger.STOPPED}; no merge until a run on main passes.`);
        return { stop: true, code: 1 };
      }
    }
    if (labels.has(ledger.STOPPED)) {
      const head = await io.mainHead();
      const v = await verdictFor(head, 'push', globs, io);
      if (v.code === 0) {
        await ctx.label('remove', ledger.STOPPED);
        log(`a run on main passed since (${short(head)}): cleared ${ledger.STOPPED}`);
      }
    }
    return undefined;
  },

  /**
   * Step 5 (research R10, FR-027): reconcile automerge/non-bot-work on every open bot PR from its commits. The label is
   * the state; the result is also kept on ctx.nonBotWork (by PR number) so step 6 acts on this pass's judgement even in
   * a dry run, where no label moves.
   */
  async reconcileNonBotWork(ctx) {
    const { io, policy, dryRun, log } = ctx;
    ctx.nonBotWork = new Map();
    for (const p of await io.openPrs()) {
      const author = p.user?.login;
      if (author !== policy.accounts.dependencyBot && author !== policy.accounts.securityHeal) continue;
      const r = await reconcileLabel(p, await io.prCommits(p.number), policy.accounts, { ...io, log }, { dryRun });
      if (r) ctx.nonBotWork.set(p.number, r.nonBotWork);
    }
    return undefined;
  },

  /**
   * Step 6 (research R11, R12): retry a measured failure the change did not cause, rebase the next eligible PR in order
   * that is behind main or conflicts, and re-request after a shared failure is fixed on main. Runs only while running
   * or waiting: while paused nothing acts, and while stopped main itself is broken, so a tick would only churn.
   * `judged` is every open bot PR with its verdict, eligible ones first in policy order.
   */
  async recover(ctx, judged, mainHead) {
    const { io, policy } = ctx;
    const globs = await requiredGlobsOnce(ctx);
    if (!globs) return { stop: true, code: 1 };
    const mainVerdict = await verdictFor(mainHead, 'push', globs, io);
    const main = { code: mainVerdict.code, failed: mainVerdict.blocking.map((c) => c.context), advisories: await advisoryState(io, mainHead) };
    const prs = judged.map((j) => ({
      p: j.p,
      v: j.v,
      check: { pr: j.p.number, code: j.verdict.code, failed: j.verdict.blocking.map((c) => c.context) },
      updates: j.v.updates ?? updatesFor(j.p),
      nonBotWork: ctx.nonBotWork?.get(j.p.number) ?? (j.p.labels ?? []).some((l) => (l?.name ?? l) === ledger.NON_BOT_WORK),
      behind: j.behind,
    }));
    const rio = {
      ...io,
      readBody: () => io.readBody(policy.dashboardItem),
      writeBody: (body) => io.writeBody(body, policy.dashboardItem),
    };
    await recover({ ...ctx, io: rio }, prs, main);
    return undefined;
  },
};

/**
 * Judge every open PR that a policy account opened or that sits on a policy branch. Diffs are read only for a PR that
 * passes preCheck. Returns every judged PR and the eligible ones in policy order.
 */
async function judge(policy, io, log) {
  const bots = new Set([policy.accounts.dependencyBot, policy.accounts.securityHeal]);
  const all = [];
  for (const p of await io.openPrs()) {
    const pre = preCheck(p, policy);
    if (pre?.reason === 'unmatched') {
      log(`unmatched: #${p.number} ${p.head?.ref}`);
      continue;
    }
    if (pre?.reason === 'author' && !bots.has(p.user?.login)) {
      if (/^(renovate\/|security-heal\/)/.test(p.head?.ref ?? '')) log(`#${p.number} ${p.head?.ref}: ineligible — author: ${pre.detail}`);
      continue;
    }
    const files = pre ? null : await io.prFiles(p.number);
    const v = pre ?? eligibility(p, files, policy);
    log(`#${p.number} ${p.head?.ref}: ${v.eligible ? `eligible (${v.id})` : `ineligible — ${v.reason}: ${v.detail}`}`);
    all.push({ p, v, files });
  }
  const eligible = all.filter((j) => j.v.eligible).sort((a, b) => orderIndex(policy, a.v.id) - orderIndex(policy, b.v.id) || a.p.number - b.p.number);
  return { all, eligible };
}

/** One controller pass. Returns the exit code. */
export async function pass({ dryRun = true } = {}, io) {
  const log = io.log ?? console.log;

  // 1. The policy.
  let policy;
  try {
    policy = await io.readPolicy();
  } catch (err) {
    log(`policy unreadable: ${err.message} — nothing done`);
    return 1;
  }
  const problems = policyProblems(policy, io.schema ?? loadSchema());
  if (problems.length) {
    log(`policy invalid — nothing done:\n  ${problems.join('\n  ')}`);
    return 1;
  }

  // 2. The ledger.
  const item = policy.ledgerItem;
  let issue;
  let comments;
  try {
    issue = await io.getIssue(item);
    if (issue && issue.state === 'open') comments = await io.listComments(item);
  } catch (err) {
    log(`ledger #${item} unreadable: ${err.message} — nothing done`);
    return 1;
  }
  if (!issue || issue.state !== 'open') {
    log(`ledger #${item} is ${issue ? issue.state : 'missing'}: automatic merging is off`);
    return 0;
  }
  const labels = new Set((issue.labels ?? []).map((l) => l?.name ?? l));
  const automerger = policy.accounts.automerge;
  const { records, ignored } = ledger.readRecords(comments, { author: automerger });
  log(`ledger #${item}: ${records.length} record(s); ${ignored.length} ignored, not posted by ${automerger}${ignored.length ? `: ${ignored.map((r) => r.url ?? r.kind).join(' ')}` : ''}`);

  const ctx = {
    policy,
    records,
    labels,
    dryRun,
    log,
    io,
    async record(kind, fields, sentence) {
      const body = ledger.formatRecord(kind, fields, sentence);
      if (dryRun) {
        log(`[dry-run] would record ${kind}: ${body.split('\n')[0]}`);
        return;
      }
      await io.postComment(item, body);
      records.push(...ledger.readRecords([{ body, user: { login: automerger } }], { author: automerger }).records);
    },
    /** Post a `skipped` record only when (state, reason) differs from the last one. */
    async skipped(state, reason, sentence) {
      if (ledger.hasRecord(records, 'skipped', { state, reason })) return;
      await ctx.record('skipped', { state, reason }, sentence);
    },
    async label(action, name) {
      if (dryRun) {
        log(`[dry-run] would ${action} label ${name}`);
        return;
      }
      if (action === 'add') await io.addLabel(item, name);
      else await io.removeLabel(item, name);
      if (action === 'add') labels.add(name);
      else labels.delete(name);
    },
  };

  // 3. Back-fill, and 4. settle main's run and apply the stop rule: in every state but off.
  for (const step of [STEPS.backfill, STEPS.settleMainRun]) {
    const r = await step(ctx);
    if (r?.stop) return r.code;
  }
  const state = deriveState({ issue, labels, records });
  await recordState(ctx, state);
  log(`state: ${state}`);

  // 5. Non-bot work labels: in every state but off.
  const nb = await STEPS.reconcileNonBotWork(ctx);
  if (nb?.stop) return nb.code;
  if (state === 'paused' || state === 'stopped') return 0;

  // Judge every open bot PR once, for recovery and the merge: eligibility, the verdict on its head, and whether it is
  // behind main (main blocks merging an outdated branch, so a behind PR is rebased first, never merged).
  const { all, eligible } = await judge(policy, io, log);
  if (!all.length) {
    log('no open bot PR this pass');
    return 0;
  }
  const requiredGlobs = await requiredGlobsOnce(ctx);
  if (!requiredGlobs) return 1;
  const mainHead = await io.mainHead();
  for (const j of all) {
    // Protection's set, plus any check the policy adds for a path this PR touches (extraRequiredContexts).
    j.globs = requiredGlobsFor(policy, j.files, requiredGlobs);
    j.verdict = await verdictFor(j.p.head.sha, 'pull_request', j.globs, io);
    j.behind = Boolean(j.p.merge_base && mainHead && j.p.merge_base !== mainHead);
  }

  // 6. Recovery: in running and waiting.
  try {
    const rc = await STEPS.recover(ctx, [...eligible, ...all.filter((j) => !j.v.eligible)], mainHead);
    if (rc?.stop) return rc.code;
  } catch (err) {
    log(`recovery failed: ${err.message} — nothing merged this pass`);
    return 1;
  }
  if (state !== 'running') return 0;

  // 7. Merge at most one.
  if (!eligible.length) {
    log('nothing eligible to merge this pass');
    return 0;
  }
  const othersBusy = eligible.some((j) => !isLockFile(j) && (j.verdict.code === 0 || j.verdict.code === 3 || (j.behind && j.verdict.code !== 1)));
  for (const j of eligible) {
    const { p } = j;
    if (isLockFile(j) && othersBusy) {
      log(`#${p.number}: lock-file maintenance waits while another eligible PR is green, pending or waiting for a rebase`);
      continue;
    }
    if (j.verdict.code !== 0) {
      log(`#${p.number}: required checks ${j.verdict.code === 1 ? 'failed' : 'pending, skipped or missing'} on ${short(p.head.sha)}`);
      continue;
    }
    if (j.behind) {
      log(`#${p.number}: behind main (merge base ${short(p.merge_base)}, main ${short(mainHead)}); main blocks an outdated branch, so it waits for a rebase`);
      continue;
    }
    if (p.mergeable === false) {
      log(`#${p.number}: the forge reports a conflict`);
      continue;
    }
    if (ledger.hasRecord(records, 'merged', { pr: p.number, head: p.head.sha })) {
      log(`#${p.number}: the ledger already records a merge of ${short(p.head.sha)}; not merged twice`);
      continue;
    }
    if (dryRun) {
      log(`[dry-run] would merge #${p.number} (${p.head.ref}) at ${short(p.head.sha)}`);
      return 0;
    }
    const r = await mergeWhenGreen({ pr: p.number, expectHead: p.head.sha, requiredGlobs: j.globs }, io);
    log(`#${p.number}: ${r.outcome} — ${r.reason}`);
    if (r.outcome !== 'merged' && r.outcome !== 'already-merged') return 1;
    await ctx.record('merged', { pr: p.number, branch: p.head.ref, head: p.head.sha, updates: j.v.updates, merge: r.mergeCommit, run: io.runUrl ?? 'local' },
      `Merged #${p.number} (${p.head.ref}) at ${short(r.mergeCommit)}: eligible under ${j.v.id}, every required check green.`);
    return 0; // one merge per pass
  }
  log('nothing to merge this pass');
  return 0;
}

// ── the real forge ────────────────────────────────────────────────────────────────────────────────────

/** The repository's API base and path: the workflow's env in CI, the origin remote by hand. */
function repoEndpoint(env) {
  if (env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY) {
    return { apiBase: `${env.GITHUB_SERVER_URL.replace(/\/$/, '')}/api/v1`, repoPath: `/repos/${env.GITHUB_REPOSITORY}` };
  }
  const { apiBase, owner, repo } = parseOrigin(readOrigin());
  return { apiBase, repoPath: `/repos/${owner}/${repo}` };
}

export function makeControllerIo(token, { env = process.env, log = console.log, fetchImpl = fetch } = {}) {
  const { apiBase, repoPath: R } = repoEndpoint(env);
  const forge = forgeClient({ apiBase, token, fetchImpl });
  // Forgejo answers 403 on /branch_protections to anyone but a repository admin, and the merging account is a restricted
  // Write collaborator (first live window, 2026-12-16). The owner's CI_DIGEST_TOKEN reads it, as for renovate-health
  // and branch-reaper; unset, the merging token is tried and the pass fails closed on its 403 (research R6).
  const protections = env.CI_DIGEST_TOKEN ? forgeClient({ apiBase, token: env.CI_DIGEST_TOKEN, fetchImpl }) : forge;
  const ok = (res, what, accept = [200]) => {
    if (!accept.includes(res.status)) throw new Error(`${what} answered ${res.status}${res.data?.message ? ` ${String(res.data.message).slice(0, 200)}` : ''}`);
    return res.data;
  };
  const pages = async (path, what) => {
    const all = [];
    for (let page = 1; page < 50; page += 1) {
      const got = ok(await forge.request('GET', `${path}${path.includes('?') ? '&' : '?'}page=${page}&limit=50`), what) ?? [];
      all.push(...got);
      if (got.length < 50) break;
    }
    return all;
  };
  let labelIds = null;
  const labelId = async (name) => {
    labelIds ??= new Map((await pages(`${R}/labels`, 'GET labels')).map((l) => [l.name, l.id]));
    const id = labelIds.get(name);
    if (!id) throw new Error(`label ${name} does not exist (node scripts/backlog.mjs setup-labels)`);
    return id;
  };
  const runUrl = env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_NUMBER
    ? `${env.GITHUB_SERVER_URL.replace(/\/$/, '')}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_NUMBER}`
    : 'local';
  return {
    log,
    runUrl,
    readPolicy: async () => loadPolicy(),
    async getIssue(n) {
      const res = await forge.request('GET', `${R}/issues/${n}`);
      if (res.status === 404) return null;
      return ok(res, `GET issues/${n}`);
    },
    listComments: (n) => pages(`${R}/issues/${n}/comments`, `GET issues/${n}/comments`),
    async postComment(n, body) {
      ok(await forge.request('POST', `${R}/issues/${n}/comments`, { body }), `POST issues/${n}/comments`, [200, 201]);
    },
    async addLabel(n, name) {
      ok(await forge.request('POST', `${R}/issues/${n}/labels`, { labels: [await labelId(name)] }), `POST issues/${n}/labels`, [200, 201]);
    },
    async removeLabel(n, name) {
      ok(await forge.request('DELETE', `${R}/issues/${n}/labels/${await labelId(name)}`), `DELETE issues/${n}/labels`, [200, 204]);
    },
    addPrLabel: async (n, name) => ok(await forge.request('POST', `${R}/issues/${n}/labels`, { labels: [await labelId(name)] }), `POST issues/${n}/labels`, [200, 201]),
    removePrLabel: async (n, name) => ok(await forge.request('DELETE', `${R}/issues/${n}/labels/${await labelId(name)}`), `DELETE issues/${n}/labels`, [200, 204]),
    openPrs: () => pages(`${R}/pulls?state=open`, 'GET pulls'),
    /** The PR's changed lines. /pulls/{n}/files carries no patch text, so the raw .diff is read. */
    async prFiles(n) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 30000);
      try {
        const res = await fetchImpl(`${apiBase}${R}/pulls/${n}.diff`, { headers: { Authorization: `token ${token}` }, signal: ac.signal });
        if (!res.ok) throw new Error(`GET pulls/${n}.diff answered ${res.status}`);
        return parseUnifiedDiff(await res.text());
      } finally {
        clearTimeout(timer);
      }
    },
    prCommits: async (n) => (await pages(`${R}/pulls/${n}/commits`, `GET pulls/${n}/commits`)).map((c) => ({ sha: c.sha, author: c.author?.login ?? null, committer: c.committer?.login ?? null })),
    async getPr(n) {
      const res = await forge.request('GET', `${R}/pulls/${n}`);
      if (res.status === 404) return null;
      return ok(res, `GET pulls/${n}`);
    },
    mainHead: async () => ok(await forge.request('GET', `${R}/branches/main`), 'GET branches/main').commit.id,
    commitStatuses: async (sha) => ok(await forge.request('GET', `${R}/commits/${sha}/status`), `GET commits/${short(sha)}/status`)?.statuses ?? [],
    commitRuns: async (sha) => ok(await forge.request('GET', `${R}/actions/runs?head_sha=${sha}`), `GET actions/runs`)?.workflow_runs ?? [],
    /** Branch protection's required set for main, read with CI_DIGEST_TOKEN. Unreadable, or no status-check rule, throws: fail closed (R6). */
    async requiredGlobs() {
      const globs = parseRequiredGlobs(ok(await protections.request('GET', `${R}/branch_protections`), 'GET /branch_protections'), 'main');
      if (!globs) throw new Error('branch protection has no status-check rule for main');
      return globs;
    },
    prComments: (n) => pages(`${R}/issues/${n}/comments`, `GET issues/${n}/comments`),
    /** The Dependency Dashboard's live body (the policy's dashboardItem). */
    readBody: async (n) => String(ok(await forge.request('GET', `${R}/issues/${n}`), `GET issues/${n}`)?.body ?? ''),
    async writeBody(body, n) {
      ok(await forge.request('PATCH', `${R}/issues/${n}`, { body }), `PATCH issues/${n}`, [200, 201]);
    },
    /**
     * One live renovate.yml run on main (research R11), through forge-pr.mjs's dispatch. A run already queued or running
     * picks the ticks up itself, so that is not a failure; anything else is.
     */
    async dispatchRenovate() {
      try {
        await cmdDispatch({ workflow: 'renovate.yml', ref: 'main', inputs: { dryRun: 'false' } }, { forge, repoPath: R, log });
      } catch (err) {
        if (/already has/.test(err.message)) {
          log(`renovate.yml is already queued or running on main; it picks the ticks up (${err.message.split('. ')[0]})`);
          return;
        }
        throw err;
      }
    },
    /** Through forge-pr.mjs's merge checks. The verdict was judged just before, by checkSha, on this same head. */
    merge: ({ pr, expectHead }) => cmdMerge({ pr, expectHead }, { forge, repoPath: R, ciStatus: () => 0, log }),
  };
}

// ── --selftest: one refused and one merged decision, in memory ─────────────────────────────────────────

export async function selftest({ log = console.log } = {}) {
  const sha = (c) => c.repeat(40);
  const policy = {
    version: 1,
    accounts: { dependencyBot: 'bot', securityHeal: 'bot', automerge: 'merger', ciDigest: 'digest' },
    ledgerItem: 1, dashboardItem: 2, routineCap: 5, majors: 'never',
    eligible: [{ id: 'patch-and-minor', branch: 'renovate/patch-and-minor', author: 'dependencyBot', updateTypes: ['patch', 'minor'] }],
    order: ['patch-and-minor'], allowedPaths: ['pnpm-lock.yaml'], pinOnlyPaths: ['.forgejo/workflows/*.yml'], deletionOnlyPaths: [],
    neverAutomerge: ['.forgejo/dependency-automerge-policy.json', 'scripts/schemas/**', 'renovate.json', 'scripts/dependency-automerge.mjs', 'scripts/lib/**'],
    neverPackages: [],
  };
  const footer = '\n\nThis PR has been generated by [Mend Renovate CLI](https://github.com/renovatebot/renovate).';
  const body = (f, t) => `| Package | Change |\n|---|---|\n| x | \`${f}\` → \`${t}\` |${footer}`;
  const green = ['guardrails / guardrails (pull_request)'].map((context) => ({ context, status: 'success', created_at: '2026-01-01T00:00:00Z' }));
  const prs = [
    { number: 1, state: 'open', mergeable: true, user: { login: 'bot' }, head: { ref: 'renovate/patch-and-minor', sha: sha('a') }, body: body('1.0.0', '2.0.0') },
  ];
  const merged = [];
  const comments = [];
  const io = {
    log: () => {}, runUrl: 'selftest',
    readPolicy: async () => policy,
    getIssue: async () => ({ state: 'open', labels: [] }),
    listComments: async () => comments,
    postComment: async (_n, b) => { comments.push({ body: b, user: { login: 'merger' } }); },
    openPrs: async () => prs.filter((p) => p.state === 'open'),
    prFiles: async () => [{ path: 'pnpm-lock.yaml', added: ['x'], removed: ['y'] }],
    prCommits: async () => [{ sha: sha('c'), author: 'bot', committer: 'bot' }],
    addPrLabel: async () => {},
    removePrLabel: async () => {},
    getPr: async (n) => prs.find((p) => p.number === n),
    commitStatuses: async () => green,
    requiredGlobs: async () => ['guardrails / guardrails (pull_request)'],
    mainHead: async () => sha('d'),
    prComments: async () => [],
    readBody: async () => '',
    writeBody: async () => {},
    dispatchRenovate: async () => {},
    merge: async ({ pr }) => { merged.push(pr); const p = prs.find((x) => x.number === pr); p.state = 'closed'; p.merged = true; return { mergeCommit: sha('m') }; },
  };
  const failures = [];
  await pass({ dryRun: false }, io);
  if (merged.length) failures.push('a green major was merged');
  prs[0].body = body('1.0.0', '1.0.1');
  await pass({ dryRun: false }, io);
  if (merged.join() !== '1') failures.push('a green eligible patch was not merged');
  if (ledger.readRecords(comments, { author: 'merger' }).records.filter((r) => r.kind === 'merged').length !== 1) failures.push('the merge was not recorded exactly once');
  if (failures.length) {
    log(`✗ dependency-automerge --selftest FAILED:\n  ${failures.join('\n  ')}`);
    return 1;
  }
  log('✓ dependency-automerge --selftest passed (a green major refused; a green eligible patch merged and recorded once)');
  return 0;
}

// ── entry ─────────────────────────────────────────────────────────────────────────────────────────────

export async function main(argv, { env = process.env, log = console.log, makeIo = makeControllerIo } = {}) {
  let cmd;
  try {
    cmd = resolveCommand(argv);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    log(err.message);
    return 2;
  }
  if (cmd.command === 'help') {
    log(USAGE);
    return 0;
  }
  if (cmd.command === 'selftest') return selftest({ log });
  const token = env.DEP_AUTOMERGE_TOKEN;
  if (!token) {
    log('DEP_AUTOMERGE_TOKEN is not set: the controller reads branch protection and merges with the merging account\'s token only.');
    return 2;
  }
  try {
    return await pass({ dryRun: cmd.dryRun }, makeIo(token, { env, log }));
  } catch (err) {
    log(`unexpected error: ${err?.stack ?? err}`);
    return 1;
  }
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
