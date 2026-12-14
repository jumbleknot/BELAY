// Feature 026 (T054): recovery, step 6 of a controller pass (research R11, R12; data-model.md "Shared failure"; a port
// of MCM's scripts/lib/automerge-recovery.mjs). Each act happens at most once per idempotency key
// (contracts/automerge-ledger.md):
//
//   retry     a red eligible PR whose every failing required job matches a MEASURED signature (lib/failure-cause.mjs):
//             tick its `rebase-branch=` box once per (pr, branch, updates, cause), never per head, because the tick
//             regenerates the branch under a new head with the same update set
//   rebase    the NEXT eligible PR in policy order that is behind main or conflicts (main blocks outdated branches):
//             tick `rebase-branch=` once per head, at most REBASE_CAP times per (pr, updates), then report it
//   shared    >=2 open bot PRs and MORE than half of them failing one required context: record `shared-failure`
//             once per episode; when that context passes on main, or dependency-advisories went failure → success,
//             tick the affected PRs and the dashboard's waiting entries, one `re-requested` per (cause, branch, updates)
//   dispatch  if anything was ticked this pass, dispatch renovate.yml once, live
//
// Recovery never edits renovate.json, an allowlist, an exemption or the policy, and never closes a PR (FR-039). A PR
// carrying non-bot work gets no tick of any kind: Renovate regenerates a ticked branch and would drop the person's
// commit. It still counts toward a shared failure, whose check is real. Node built-ins only.

import * as ledger from './automerge-ledger.mjs';
import { classify, jobOf, parseDigest, usableDigests } from './failure-cause.mjs';
import { findBoxes, tickCheckbox } from './renovate-dashboard.mjs';
import { updatesHash } from './automerge-policy.mjs';

/** `guardrails / sast (pull_request)` → `guardrails/sast`: one key for a context on either event. */
export const contextKey = (context) => String(context).replace(/\s*\((?:push|pull_request)\)\s*$/, '').replace(/\s*\/\s*/g, '/').trim();

/** The open `shared-failure` record for `cause` (recorded, and not yet followed by a `re-requested`), or null. */
function sharedOpen(records, cause) {
  let open = null;
  for (const r of records) {
    if (r.cause !== cause) continue;
    if (r.kind === 'shared-failure') open = r;
    else if (r.kind === 're-requested') open = null;
  }
  return open;
}

/**
 * The shared-failure rule (data-model.md Shared failure), exported once so the weekly report uses the same function:
 * the contexts that more than half of >=2 open bot PRs fail. `checks` is one `{pr, code, failed[]}` per open bot PR.
 * @returns {{context: string, prs: number[], since: string | null}[]}
 */
export function sharedFailures(checks, { records = [] } = {}) {
  const failing = new Map();
  for (const c of checks) {
    if (c?.code !== 1) continue;
    for (const key of new Set((c.failed ?? []).map(contextKey))) failing.set(key, [...(failing.get(key) ?? []), c.pr]);
  }
  return [...failing]
    .filter(([, prs]) => checks.length >= 2 && prs.length * 2 > checks.length)
    .map(([context, prs]) => ({ context, prs, since: sharedOpen(records, context)?.at ?? null }));
}

const isLockFile = (v) => v?.id === 'lock-file-maintenance' || (v?.entry?.updateTypes ?? []).includes('lockFileMaintenance');

/**
 * Step 6.
 * @param ctx   the pass context: {io, records, policy, dryRun, log, record(kind, fields, sentence)}; io carries
 *              readBody/writeBody (the dashboard), prComments(n), dispatchRenovate() and runUrl
 * @param prs   every open bot PR, eligible ones first in policy order:
 *              {p, v (eligibility verdict), check: {pr, code, failed[]}, updates, nonBotWork, behind}
 * @param main  main's head: {code, failed[] (contexts), advisories ('success' | 'failure' | 'error' | null)}
 */
export async function recover(ctx, prs, main = {}) {
  const { io, records, dryRun, log } = ctx;
  let ticks = 0;
  const tick = async (branch, key, why) => {
    if (dryRun) {
      log(`[dry-run] would tick ${key ? `${key}=` : ''}${branch}: ${why}`);
      return false;
    }
    const r = await tickCheckbox(io, branch, { key });
    if (r.status === 'ticked') {
      ticks += 1;
      log(`ticked ${r.marker}: ${why}`);
      return true;
    }
    log(`could not tick ${key ? `${key}=` : ''}${branch} (${r.status}): ${why}`);
    return false;
  };
  const leftToAPerson = (p, what) => log(`#${p.number}: ${what}, and carries non-bot work — no rebase, retry or re-request; left to a person`);

  // Retry: every red eligible PR whose failure the change did not cause.
  const ciDigest = ctx.policy?.accounts?.ciDigest;
  for (const { p, v, check, updates, nonBotWork } of prs) {
    if (!v.eligible || check.code !== 1) continue;
    if (nonBotWork) { leftToAPerson(p, 'red'); continue; }
    const branch = p.head.ref;
    const head = p.head.sha;
    const found = usableDigests(await io.prComments(p.number), { author: ciDigest, head, pr: p.number });
    if (found.ignored.length) log(`#${p.number}: ignored ${found.ignored.length} CI failure digest(s) not posted by ${ciDigest}: ${found.ignored.map((r) => r.url ?? r.kind).join(' ')}`);
    const verdict = classify((check.failed ?? []).map(jobOf), found.digests.map(parseDigest).filter(Boolean));
    if (verdict.caused !== 'not-change') {
      log(`#${p.number}: red, and not a measured failure the change did not cause — no retry`);
      continue;
    }
    const cause = verdict.signatures.join('+');
    if (ledger.hasRecord(records, 'retried', { pr: p.number, branch, updates, cause })) {
      log(`#${p.number}: already retried once for this update set and cause (${cause}) — it stays red for a person`);
      continue;
    }
    if (await tick(branch, 'rebase-branch', `#${p.number} failed for a reason the change did not cause (${cause})`)) {
      await ctx.record('retried', { pr: p.number, branch, head, updates, cause, run: io.runUrl ?? 'local' },
        `Retried #${p.number} (${branch}) once: every failing job matches the measured signature ${cause}, so the change did not cause it.`);
    }
  }

  // Rebase the next eligible PR in order that is behind main or conflicts. The lock file goes last: it is rebased only
  // when no other eligible PR is still in play.
  const inPlay = prs.filter((x) => x.v.eligible && x.check.code !== 1);
  for (const { p, v, updates, nonBotWork, behind } of inPlay) {
    if (!behind && p.mergeable !== false) continue;
    if (isLockFile(v) && inPlay.some((x) => !isLockFile(x.v))) continue;
    const why = p.mergeable === false ? 'conflicts with main' : 'is behind main';
    if (nonBotWork) { leftToAPerson(p, why); continue; }
    if (ledger.hasRecord(records, 'rebased', { pr: p.number, head: p.head.sha })) {
      log(`#${p.number}: a rebase was already requested at ${p.head.sha.slice(0, 8)}; waiting for Renovate`);
      break;
    }
    const n = ledger.rebaseCount(records, p.number, updates);
    if (n >= ledger.REBASE_CAP) {
      log(`#${p.number}: still ${why === 'is behind main' ? 'behind' : 'conflicting'} after ${n} rebases of this update set — reported, left to a person`);
      continue;
    }
    if (await tick(p.head.ref, 'rebase-branch', `#${p.number} ${why}`)) {
      await ctx.record('rebased', { pr: p.number, branch: p.head.ref, head: p.head.sha, updates },
        `Requested a rebase of #${p.number} (${p.head.ref}): it ${why} (rebase ${n + 1} of at most ${ledger.REBASE_CAP} for this update set).`);
    }
    break;
  }

  // Shared failure: more than half of >=2 open bot PRs failing one required context.
  for (const { context, prs: failing } of sharedFailures(prs.map((x) => x.check), { records })) {
    if (sharedOpen(records, context)) continue;
    await ctx.record('shared-failure', { cause: context, prs: failing.join(','), state: main.advisories ?? 'unknown' },
      `Shared failure: ${failing.length} of ${prs.length} open bot PRs fail ${context}. A fix on main re-requests them; until then nothing is retried for it.`);
    log(`shared failure: ${failing.length} of ${prs.length} open bot PRs fail ${context}`);
  }

  // A fixed shared cause: re-request the affected PRs and the dashboard's waiting entries.
  for (const cause of new Set(records.filter((r) => r.kind === 'shared-failure').map((r) => r.cause))) {
    const open = sharedOpen(records, cause);
    if (!open) continue;
    const greenOnMain = main.code !== undefined && main.code !== 3 && !(main.failed ?? []).map(contextKey).includes(cause);
    const advisoriesFixed = open.state === 'failure' && main.advisories === 'success';
    if (!greenOnMain && !advisoriesFixed) {
      log(`shared failure ${cause}: not fixed on main yet — nothing re-requested`);
      continue;
    }
    const affected = prs.filter(({ check }) => check.code === 1 && (check.failed ?? []).map(contextKey).includes(cause));
    for (const { p } of affected.filter((x) => x.nonBotWork)) leftToAPerson(p, `failed ${cause}`);
    const targets = affected.filter((x) => !x.nonBotWork).map(({ p, updates }) => ({ branch: p.head.ref, key: 'rebase-branch', updates }));
    const waiting = findBoxes(await io.readBody())
      .filter((b) => !b.checked && (b.section === 'Rate-Limited' || b.section === 'Awaiting Schedule'))
      .map((b) => ({ branch: b.branch, key: b.key, updates: updatesHash([]) }));
    for (const t of [...targets, ...waiting]) {
      if (ledger.hasRecord(records, 're-requested', { cause, branch: t.branch, updates: t.updates })) continue;
      if (await tick(t.branch, t.key, `the shared failure ${cause} is fixed on main`)) {
        await ctx.record('re-requested', { cause, branch: t.branch, updates: t.updates }, `Re-requested ${t.branch}: the shared failure ${cause} is fixed on main.`);
      }
    }
  }

  if (ticks > 0) {
    await io.dispatchRenovate();
    log(`dispatched renovate.yml once, live, for ${ticks} tick(s)`);
  }
  return { ticks };
}
