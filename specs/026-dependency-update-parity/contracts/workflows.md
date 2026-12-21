# Contract: workflow changes

Each workflow is pinned by a guard test under `scripts/__tests__/`. Guards are updated to assert the new premise and
are never deleted (FR-041).

## New: `.forgejo/workflows/dependency-automerge.yml`

| Property | Value |
| --- | --- |
| Triggers | `schedule: '*/30 * * * *'`, `workflow_dispatch` (input `dryRun`, default `true`). Never `pull_request` or `push`. |
| Runner | `belay` (container), never `belay-host`; the job holds a token that can merge |
| Concurrency | `group: dependency-automerge`, `cancel-in-progress: false` |
| Steps | checkout `main` with `persist-credentials: false`; set up Node at the pinned version; run `node scripts/dependency-automerge.mjs [--apply]`; publish the failure digest last |
| Install | Node built-ins only, with no `pnpm install` (MCM measured 12–17 s per pass) |
| Tokens | `DEP_AUTOMERGE_TOKEN`, only in the controller step; `CI_DIGEST_TOKEN` in the same step, for the `/branch_protections` read only (admin-only endpoint) |
| `--apply` | on `schedule`, or on a dispatch with `dryRun=false`. A dry run prints the decisions and writes nothing. |

**A pass runs in this order**, and any read failure exits 1 having merged nothing:

1. Load and validate the policy.
2. Read the ledger, trusting `accounts.automerge` only.
3. Back-fill missing `merged` records (R5).
4. Settle `main-run` for the last merge, and apply the stop rule.
5. Reconcile the `automerge/non-bot-work` labels.
6. Recover: retry, rebase the next PR in order, re-request after a shared fix.
7. Merge at most one PR, the first green eligible one by `order`, if the state is `running`.

The workflow is pinned by the new `dependency-automerge-workflow.guard.test.mjs`. It also asserts that no workflow
with a `pull_request` trigger references `DEP_AUTOMERGE_TOKEN`.

## Changed: `.forgejo/workflows/renovate.yml`

- **New job `advisory-check`**: runner `belay`.
  - It runs `node scripts/dependency-advisory-check.mjs`, which runs `sast-scan.mjs --scope full --only` with the
    SCA audit scanners, then `check-sast-findings.mjs`.
  - It posts the status `dependency-advisories` with `GITHUB_TOKEN`, as `success`, `failure` or `error`.
  - Its last line is `verdict=<pass|fail|unable> findings=<n>`.
- **The `renovate` job** gains `needs: advisory-check` and `if: ${{ !cancelled() }}`.
- **The preflight** also checks `GET /user` login equals `accounts.dependencyBot`.
- **The digest recorder** (Story 11) runs just before Renovate, with `continue-on-error` and only `RENOVATE_TOKEN`; a
  dry-run dispatch passes `--dry-run`. The Renovate step reads the record at its `ref` output
  ([digest-record.md](digest-record.md)).
- **`renovate-workflow.guard.test.mjs`** gains assertions for:
  - the job order;
  - `!cancelled()`;
  - that the advisory status is never in the required set;
  - the identity preflight.

## Changed: `.forgejo/workflows/security-heal.yml` and `scripts/security-heal.mjs`

- **No native auto-merge**: the `scheduleMerge` (`merge_when_checks_succeed`) call is removed. The controller merges
  the heal PR under the `security-heal` entry.
- **The heal PR body** ends with the trailer `<!-- security-heal -->`.
- **`BOT`** is read from `accounts.securityHeal`.
- **Non-bot commits are left alone**: before pushing, the script reads the existing PR's commits. If any commit is
  not by `accounts.securityHeal`, it does not force-push, and its verdict reads `left alone: carries non-bot work`.
- **Unfixable advisories**: one backlog item per advisory id, replacing the single umbrella issue (R13).
- **The verdict**: an exception from the scan gives `unable to check`.
- **`security-heal-workflow.guard.test.mjs`** asserts the absence of `merge_when_checks_succeed` and keeps every
  existing assertion.

## Changed: `.forgejo/workflows/renovate-health.yml` and `scripts/renovate-health.mjs`

The schedule and tokens are unchanged. The report gains the sections in [weekly-report.md](weekly-report.md). It reads
the policy, the ledger and `dependency-advisories`.

## Unchanged, and asserted unchanged

`guardrails.yml` jobs and triggers (FR-018). The only addition is the allowlist-pin rule (R9), run inside the existing
`scripts:lint` target.
