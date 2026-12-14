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
import { cmdMerge, forgeClient } from './forge-pr.mjs';
import * as ledger from './lib/automerge-ledger.mjs';
import { eligibility, loadPolicy, loadSchema, orderIndex, parseUnifiedDiff, policyProblems, preCheck } from './lib/automerge-policy.mjs';
import { mergeWhenGreen, verdictFor } from './dependency-batch.mjs';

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

/** Hooks for steps 3–6. Each returns `{stop: true, code}` to end the pass, or nothing to go on. Filled by later stories. */
export const STEPS = {
  async backfill() {},
  async settleMainRun() {},
  async reconcileNonBotWork() {},
  async recover() {},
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
    const v = pre ?? eligibility(p, await io.prFiles(p.number), policy);
    log(`#${p.number} ${p.head?.ref}: ${v.eligible ? `eligible (${v.id})` : `ineligible — ${v.reason}: ${v.detail}`}`);
    all.push({ p, v });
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

  // 3–6. Later stories.
  for (const step of [STEPS.backfill, STEPS.settleMainRun, STEPS.reconcileNonBotWork, STEPS.recover]) {
    const r = await step(ctx);
    if (r?.stop) return r.code;
  }

  // 7. Merge at most one.
  const { eligible } = await judge(policy, io, log);
  if (!eligible.length) {
    log('nothing eligible to merge this pass');
    return 0;
  }
  let requiredGlobs;
  try {
    requiredGlobs = await io.requiredGlobs();
  } catch (err) {
    log(`branch protection unreadable (${err.message}): nothing merged. The built-in context list is never used for a merge decision.`);
    await ctx.skipped('running', 'protection-unreadable', `Nothing merged: branch protection could not be read with the merging token (${err.message}).`);
    return 1;
  }
  for (const j of eligible) j.verdict = await verdictFor(j.p.head.sha, 'pull_request', requiredGlobs, io);
  const othersBusy = eligible.some((j) => !isLockFile(j) && (j.verdict.code === 0 || j.verdict.code === 3));
  for (const j of eligible) {
    const { p } = j;
    if (isLockFile(j) && othersBusy) {
      log(`#${p.number}: lock-file maintenance waits while another eligible PR is green or pending`);
      continue;
    }
    if (j.verdict.code !== 0) {
      log(`#${p.number}: required checks ${j.verdict.code === 1 ? 'failed' : 'pending, skipped or missing'} on ${short(p.head.sha)}`);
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
    const r = await mergeWhenGreen({ pr: p.number, expectHead: p.head.sha, requiredGlobs }, io);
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
    /** Branch protection's required set for main. Unreadable, or no status-check rule, throws: fail closed (R6). */
    async requiredGlobs() {
      const globs = parseRequiredGlobs(ok(await forge.request('GET', `${R}/branch_protections`), 'GET /branch_protections'), 'main');
      if (!globs) throw new Error('branch protection has no status-check rule for main');
      return globs;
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
    order: ['patch-and-minor'], allowedPaths: ['pnpm-lock.yaml'], pinOnlyPaths: [], deletionOnlyPaths: [],
    neverAutomerge: ['.forgejo/dependency-automerge-policy.json', 'scripts/schemas/**', 'renovate.json', '.forgejo/workflows/dependency-automerge.yml', 'scripts/dependency-automerge.mjs', 'scripts/lib/**'],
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
    getPr: async (n) => prs.find((p) => p.number === n),
    commitStatuses: async () => green,
    requiredGlobs: async () => ['guardrails / guardrails (pull_request)'],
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
