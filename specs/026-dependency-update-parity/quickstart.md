# Quickstart: validating dependency update parity

This guide is for the Engineer, working with the coding agent, who proves the feature end to end. Formats and exit
codes are in [contracts/](contracts/), and fields are in [data-model.md](data-model.md).

## 0. Owner prerequisites (FR-044): stop and ask at each step

1. **The merging account.** Create `belay-automerge`: restricted, a Write collaborator on this repository only, on no
   push allowlist, with its own email.
2. **Its token.** Issue a token with `write:repository` and `write:issue`, and store it as the Actions secret
   `DEP_AUTOMERGE_TOKEN`.
3. **Prove the token can read the required checks.** Dispatch the controller as a dry run (step 2). Its log shows the
   required set, or a `skipped` reason naming `/branch_protections`.
4. **The ledger issue.** Create "Dependency automerge ledger", labelled `status/bot-managed`. Put its number and the
   dashboard's number in the policy.
5. **The digest account.** Confirm which account owns `CI_DIGEST_TOKEN`, and put it in `accounts.ciDigest`.
6. **The labels.** Run `node scripts/backlog.mjs setup-labels`. It creates `automerge/paused`, `automerge/stopped` and
   `automerge/non-bot-work`.

## 1. Gates that run locally

```bash
CI=true pnpm install --frozen-lockfile                 # in the worktree
pnpm nx run scripts:lint --output-style=static         # policy, renovate-config C1–C12, allowlist pins, overrides
pnpm nx run scripts:test --output-style=static         # unit, guard and coverage tests
node scripts/check-renovate-config.mjs --selftest      # every new BREAKS mutation is reported
```

**Expected**: everything passes, and the SKIP count is 0. The FR-042 list maps to these tests:

| Test file | Requirements |
| --- | --- |
| `automerge-policy.test.mjs` | FR-002, FR-003, FR-004, FR-011, FR-013, FR-046 |
| `dependency-automerge.test.mjs` | FR-008, FR-019, FR-027, FR-028, FR-029, FR-032 |
| `automerge-ledger.test.mjs` | FR-031, FR-032 |
| `check-override-consistency.test.mjs` | FR-025 |
| `check-renovate-config.test.mjs`, rule C8 | FR-026 |
| `check-allowlist-pins.test.mjs` | FR-046 |

## 2. Controller dry run against the live forge

```bash
node scripts/forge-pr.mjs dispatch dependency-automerge.yml --ref main     # dryRun defaults to true
node scripts/ci-status.mjs status --sha <main sha>
```

**Expected**: the run lists, for each open bot PR, its eligibility verdict and the decision it would make. It writes
nothing to the forge.

## 3. Story checks on the live forge (after merge, before the first window)

| Story | Action | Expected |
| --- | --- | --- |
| 2 | Add `automerge/paused` to the ledger issue, then let an eligible PR go green | It stays open, and one `skipped state=paused` record appears. Remove the label: the PR merges at the next pass. |
| 3 | As the owner, open a PR copying a bot PR's footer, branch name and table; get it green | Not merged. The dry-run log says `author`. |
| 3 | Set `accounts.automerge` equal to `accounts.dependencyBot` in a branch | `scripts:test` fails on FR-013 (`US3-AC5: the account inequalities hold`). `scripts:lint` reads the policy but does not check the accounts. |
| 7 | Push a commit from a person to an eligible bot PR | The label is added within one pass. A behind PR gets no rebase tick and is reported. When green, it merges. |
| 8 | Post a valid-looking ledger trailer from another account | No decision changes, and the next weekly report lists it under "Ignored". |
| 9 | `node scripts/dependency-batch.mjs merge-when-green <closed pr>` | Exit 1, `outcome=nothing-merged`. |
| 9 | `node scripts/dependency-batch.mjs wait-for-main --sha <sha> --timeout 5` on a pending run | Exit 3, `outcome=timeout`. |

## 4. The live window (FR-045, Done when)

On the first Wednesday after delivery:

1. **The advisory check ran before the window.** `dependency-advisories` is on `main`'s head before `renovate` ran
   (`ci-status.mjs status --sha`).
2. **The batch is within the cap.** The window created at most 5 routine PRs, and the first window may exceed this
   while backlog clears.
3. **The batch cleared on its own.** By the end of the same day (UTC) every eligible green PR has merged, with these
   ledger records, each by `belay-automerge`:
   - a `merged` record;
   - a `main-run outcome=passed` record;
   - for the lock-file refresh, a `merged` record that is the last one.
4. **No hands were needed**: zero hand merges, zero dashboard ticks by a person, and zero hand-started bot runs. Check
   the PRs' `merged_by`, the dashboard's history, and the workflow runs.
5. **The report tells the story.** The 08:30 weekly report shows the merges with their outcomes, `routine n/5`, the
   waiting trend, and both always-present sections.

Record the results in the feature's close-out. A green dry run does not satisfy FR-045.
