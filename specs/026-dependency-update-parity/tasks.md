---
description: "Task list for feature 026, dependency update parity"
---

# Tasks: Dependency update parity

**Input**: design documents in `specs/026-dependency-update-parity/`. They are [plan.md](plan.md),
[spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/) and
[quickstart.md](quickstart.md).

**Tests**: REQUIRED. This follows the constitution's "Test-Driven Development" and the TDD checkpoint format in
`docs/templates/feature-test-tasks-template.md`.

- Every test task names its scenarios and carries **Verify RED**. Its paired implementation task carries **Verify
  GREEN**.
- When a behaviour already exists, RED is a **mutation RED**: apply the named source edit, watch the test fail, then
  revert the edit.

**Working directory**: the worktree `/home/coder/worktrees/026-dependency-update-parity`, never `/workspaces/belay`.

**Running tests**: one file at a time with `node --test <file>`. Node's flags go **before** the path; a
`--test-name-pattern` written after the path runs everything. Gates run through Nx with `--output-style=static`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: the task can run in parallel with others (different files, and no dependency on an incomplete task).
- **[USn]**: the user story in spec.md that the task belongs to.

---

## Phase 1: Setup

- [X] T001 **Doc-impact sweep** (constitution "Documentation"). Run while generating this file, on 2026-12-14.
  - **Command**: `git grep --untracked -n -F "<term>" -- '*.md' ':!specs/' ':!docs/proposals/' ':!docs/decisions/'`
  - **Terms**: `ADR-0007`, `automerge`, `auto-merge`, `platformAutomerge`, `prHourlyLimit`, `push to a bot branch`,
    `merge_when_checks_succeed`, `docker digest pins`, `docker base images`, `main carries an advisory it cannot fix`,
    `lock files first`, `merge themselves`, `275`, `25 × 11`, `UNMATCHED`, `rule C1`, `C1–C11`, `Forgejo's auto-merge`,
    `Forgejo auto-merge`, `schedule its auto-merge`, `scheduled auto-merge` (the last two added after `/speckit-analyze`
    finding I1).
  - **Hits and their dispositions**:
    - [x] `AGENTS.md:65`: the ADR-0007 index line → T088 (add the ADR-0009 line, and mark ADR-0007 superseded in part).
    - [x] `docs/porting/repo-foundation-setup.md:693`, `:694`, `:696`, `:700`, `:752`: self-merging tracks, "at most
      4, lock files first", "automerge on the lock-file and patch tracks only", "push to a bot branch yourself" → T085.
    - [x] `docs/runbooks/ci.md:214`: ADR-0007 cited for the heal schedule → no change. The schedule still stands under
      ADR-0007.
    - [x] `docs/runbooks/ci.md:224`, `:228`: the heal "schedules Forgejo's auto-merge"; one umbrella issue → T083.
    - [x] `docs/runbooks/ci.md:303`: the evidence floor of 275 → T083 (becomes 325).
    - [x] `docs/runbooks/ci.md:327`: the `RENOVATE_TOKEN` secrets row → T083 (add the `DEP_AUTOMERGE_TOKEN` row).
    - [x] `docs/runbooks/renovate.md:5-7`, `:20`, `:34`, `:61-68`, `:83`, `:140`, `:279`: the tracks, the window limit
      and order, C1–C11, Forgejo auto-merge, "never push to a bot branch", the UNMATCHED re-pin, native automerge
      → T082.
    - [x] `docs/runbooks/image-scanning.md:69`: an UNMATCHED entry on a bot re-pin → T084 (now a lint failure, R9).
    - [x] `openwiki/decisions/adr-0004-renovate-dependency-bot.md:16-18` → T087.
    - [x] `openwiki/decisions/adr-0007-self-merging-dependency-fixes.md` (whole page) → T087.
    - [x] `openwiki/decisions/index.md:6`, `:9` → T087.
    - [x] `openwiki/runbooks/ci.md:125`, `:130` → T087.
    - [x] `openwiki/runbooks/renovate.md:4`, `:15-31` → T087.
    - [x] `openwiki/runbooks/index.md:11` → T087.
    - [x] `openwiki/runbooks/image-scanning.md:29` → T087.
    - [x] `openwiki/invariants/secrets-management.md:25`: the token table → T086 (add `DEP_AUTOMERGE_TOKEN` and the
      `belay-automerge` account).
    - [x] `docs/runbooks/ci.md:327` and `openwiki/invariants/secrets-management.md:25`: the `RENOVATE_TOKEN` row says
      the heal step uses it to "schedule its auto-merge" → T083 and T086 (rewrite the row; the controller merges).
    - [x] `docs/runbooks/renovate.md:64`: "the scheduled auto-merge fires" → T082.
    - [x] No hits for `merge_when_checks_succeed`, `docker digest pins`, `docker base images` or `25 × 11` outside
      specs. The code hits for these are covered by the tasks below.
- [X] T002 **Record the test baseline** (feature 016, FR-040). Run this before the first code task:
  `node scripts/backlog.mjs record-tests --spec specs/026-dependency-update-parity --point baseline`.
  - Record the count and the commit it prints in this task. It also comments the baseline on proposal #147.
  - On a non-zero exit (3, 4 or 5), record the counts and the exit code here and continue.
  - **Recorded 2026-12-14**: 2211 test declarations at `0af74b3`, exit 0, posted on proposal #147.
- [X] T003 Replace the worktree's symlinked `node_modules` with a real install.
  - **Command**: `rm node_modules && CI=true pnpm install --frozen-lockfile` in the worktree.
  - **Why**: any `pnpm nx` target needs a real install (`docs/runbooks/devcontainer.md`).
  - **Done when**: `pnpm nx run scripts:test --output-style=static` passes on the unchanged tree and prints its test
    count.
  - **Done 2026-12-14**: `scripts:test` (uncached) → tests 1814, pass 1814, fail 0, skipped 0.
- [X] T004 **Owner gate notice** (FR-044). Copy quickstart §0's six owner steps into the PR description draft as an
  unchecked list. Code work continues without them. Work **stops and asks** before T092, the first live controller
  pass.
  - **Done when**: the list is in the draft, and each step names who performs it.
  - **Done 2026-12-14**: the draft is `/home/coder/worktrees/026-dependency-update-parity.pr-draft.md` (untracked).

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the policy loader, the ledger, the shared pin detectors, repeatable flags and the event-scoped check
verdict. Every story uses them.

- [X] T005 [P] Test the policy schema and `policyProblems()` in `scripts/__tests__/automerge-policy.test.mjs`.
  - **Scenarios covered**: US1-AC3 (`majors` is only `"never"`), US1-AC4 (the self-exclusions are required), US3-AC5
    (`dependencyBot == automerge` is refused). It also covers `automerge == ciDigest`, `dependencyBot == ciDigest`,
    `order` not equal to the `eligible` ids, `lock-file-maintenance` not last, `ledgerItem: 0`, `major` in
    `updateTypes`, and an unknown key.
  - **Fields under test**: `data-model.md` Auto-merge policy (`version`, `accounts`, `ledgerItem`, `eligible[]`,
    `order[]`, `neverAutomerge[]`, `majors`, `routineCap`) and Account settings (`dependencyBot`, `securityHeal`,
    `automerge`, `ciDigest`).
  - **Verify RED**: `node --test scripts/__tests__/automerge-policy.test.mjs` → fails with
    `ERR_MODULE_NOT_FOUND … scripts/lib/automerge-policy.mjs`.
- [X] T006 Create `scripts/schemas/dependency-automerge-policy.schema.json` and `scripts/lib/automerge-policy.mjs`
  (`loadPolicy`, `policyProblems`, `orderIndex`), per [contracts/automerge-policy.md](contracts/automerge-policy.md).
  It enforces `data-model.md` Auto-merge policy.`updateTypes` (never `major`), Auto-merge policy.`order` (exactly the
  eligible ids, `lock-file-maintenance` last), Auto-merge policy.`routineCap`, Auto-merge policy.`majors`
  (`"never"` only) and Auto-merge policy.`neverAutomerge` (the self-exclusions). It also enforces Account
  settings.`dependencyBot`, Account settings.`securityHeal`, Account settings.`automerge` and Account
  settings.`ciDigest`: the name pattern and the inequalities. Use no dependency beyond Node
  built-ins; schema validation is a small hand-written checker for the keywords the schema uses.
  - **Prerequisite**: T005 RED.
  - **Verify GREEN**: `node --test scripts/__tests__/automerge-policy.test.mjs` → 0 failures.
- [X] T007 Create `.forgejo/dependency-automerge-policy.json` exactly as in
  [contracts/automerge-policy.md](contracts/automerge-policy.md).
  - Leave `accounts.ciDigest`, `ledgerItem` and `dashboardItem` as the placeholders the contract shows. T092 fills
    them after the owner steps.
  - **Done when**: `loadPolicy()` parses the file, and `policyProblems()` reports exactly the placeholder problems
    (`ledgerItem`, `dashboardItem`, `ciDigest`) and nothing else.
- [X] T008 [P] Test the ledger in `scripts/__tests__/automerge-ledger.test.mjs`, per
  [contracts/automerge-ledger.md](contracts/automerge-ledger.md).
  - **What it covers**:
    - the `formatRecord`/`parseTrailer` round trip for every kind;
    - only the last trailer in a body is read;
    - `readRecords` without `author` throws;
    - a record from another author goes to `ignored[]`;
    - a quoted genuine record is ignored and the genuine one counts once;
    - the idempotency keys from `data-model.md` Automatic merge record (`kind`, `pr`, `head`, `updates`, `cause`,
      `merge`, `outcome`).
  - **Scenarios covered**: US8-AC1, US8-AC2, US2-AC6.
  - **Verify RED**: `node --test scripts/__tests__/automerge-ledger.test.mjs` → `ERR_MODULE_NOT_FOUND …
    automerge-ledger.mjs`.
- [X] T009 Create `scripts/lib/automerge-ledger.mjs`, ported from MCM:`scripts/lib/automerge-ledger.mjs`, with
  `deploy` renamed to `main-run` and `missing-record` added. Values follow `data-model.md` Automatic merge record
  (`kind`, `outcome`).
  - **Prerequisite**: T008 RED.
  - **Verify GREEN**: `node --test scripts/__tests__/automerge-ledger.test.mjs` → 0 failures.
- [X] T010 [P] Test `pinLineDetectors()` in `scripts/__tests__/check-renovate-config.test.mjs`.
  - **What it covers**: the export exists and recognises an action SHA line, `node-version:`, a `FROM …@sha256:`
    line, `SEMGREP_PIN = '…'`, `ARG POWERSHELL_VERSION=…` and a versioned installer URL. It rejects an ordinary code
    line.
  - **Scenarios covered**: US1-AC8 (pin-group PRs touching workflows and scripts stay eligible).
  - **Verify RED**: `node --test --test-name-pattern "pinLineDetectors" scripts/__tests__/check-renovate-config.test.mjs`
    → fails with `pinLineDetectors is not a function`.
  - **Observed RED**: under ESM the missing export fails at link time: `does not provide an export named
    'pinLineDetectors'`. Same cause.
- [X] T011 Export the C6 detectors as `pinLineDetectors()` from `scripts/check-renovate-config.mjs`, with no behaviour
  change to C6.
  - **Prerequisite**: T010 RED.
  - **Verify GREEN**: the T010 command passes 0 failures. `node --test scripts/__tests__/check-renovate-config.test.mjs`
    still passes all 86 earlier tests.
- [X] T012 [P] Test repeatable value flags in `scripts/__tests__/argv-contract-values.test.mjs`, next to the existing
  `partitionArgsWithValues` tests.
  - **Behaviour today**: value-taking flags already exist, but a repeated flag silently keeps the last value
    (`values.set`, `scripts/lib/argv-contract.mjs:134`, `:141`).
  - **New cases**:
    - a flag declared in a new `repeatable` list collects every occurrence in order (`--section a --section b` gives
      `['a','b']`);
    - repeating a flag that is **not** declared repeatable is an `ArgvError`, never last-wins;
    - every existing test still passes.
  - **Scenarios covered**: US9-AC1 (a mistyped invocation does nothing).
  - **Verify RED**: `node --test --test-name-pattern "repeat" scripts/__tests__/argv-contract-values.test.mjs` → fails;
    the second value overwrites the first and no error is raised.
- [X] T013 Extend `partitionArgsWithValues` in `scripts/lib/argv-contract.mjs` with a `repeatable` list. A repeat of
  any other value flag is refused.
  - **Prerequisite**: T012 RED.
  - **Before changing the default**: grep every caller of `partitionArgsWithValues`. Confirm that none relies on
    last-wins, and record the callers checked here.
  - **Callers checked 2026-12-14**: `check-dependency-downgrade.mjs`, `registry-retention.mjs`, `count-repo-metrics.mjs`,
    `forge-pr.mjs` (merge, wait, dispatch: dispatch already refused a repeated `--input` by hand), `pdlc-release.mjs`
    and `security-heal.mjs`. No workflow or Nx target repeats a value flag, and all 141 caller tests pass.
  - **Verify GREEN**: `node --test scripts/__tests__/argv-contract-values.test.mjs scripts/__tests__/forge-pr.test.mjs`
    → 0 failures.
- [X] T014 [P] Test an event-scoped commit verdict in `scripts/__tests__/ci-status.test.mjs`. The function under test
  is `checkSha({sha, event, statuses, runs, requiredGlobs})`.
  - **Behaviour**:
    - Code 0 only when every required context for that event is a success.
    - 1 on a failure. 3 on pending or missing.
    - `skipped` counts as not passed.
    - `push` and `pull_request` contexts never mix.
  - **Scenarios covered**: US1-AC2, US2-AC3, US2-AC4.
  - **Verify RED**: `node --test --test-name-pattern "checkSha" scripts/__tests__/ci-status.test.mjs` → fails with
    `checkSha is not a function`.
- [X] T015 Add and export `checkSha` in `scripts/ci-status.mjs`. Compose the existing `selectEventContexts`,
  `collapseToNewestPerContext`, `resolveRequiredGlobs` and `exitCodeForVerdict`. Do not duplicate them.
  - **Prerequisite**: T014 RED.
  - **Verify GREEN**: the T014 command passes. `node --test scripts/__tests__/ci-status.test.mjs` passes in full.

**Checkpoint**: the policy, ledger, detectors, flags and verdict are in place.

---

## Phase 3: User Story 1: eligible updates merge themselves under one written policy (P1) 🎯 MVP

**Goal**: the controller merges one green, eligible PR per pass, under the written policy. Majors, PRs that change the
policy, and stale-allowlist re-pins never merge.

**Independent test**: with forge doubles, one green PR of each kind gets these decisions:

- the policy's kinds merge;
- a major is refused;
- a PR that edits the policy is refused;
- an approval-held update is refused;
- a red PR is refused.

Live, this is quickstart §3 and §4.

### Tests for User Story 1

- [X] T016 [P] [US1] Test `preCheck()` and `eligibility()` in `scripts/__tests__/automerge-policy.test.mjs`. Cover
  each reason in `data-model.md` Eligibility verdict (`reason`):
  - `draft`, `author`, `footer`, `never-automerge`, `path`;
  - `pin-only`: a workflow diff that changes one `uses:` SHA is eligible, and the same diff plus a `run:` line is not;
  - `deletion-only`: an allowlist removal is eligible, and an added line is not;
  - `table`, `major`, `never-package` (`github/spec-kit`), `type`.

  Also cover these eligible cases: the heal PR with its `<!-- security-heal -->` footer, the lock-file PR, and a
  digest pin.
  - **Scenarios covered**: US1-AC1, US1-AC3, US1-AC4, US1-AC5, US1-AC8, US1-AC9 (deletion half).
  - **Verify RED**: `node --test --test-name-pattern "eligibility|preCheck" scripts/__tests__/automerge-policy.test.mjs`
    → fails with `eligibility is not a function`.
- [X] T017 [P] [US1] Test the controller's merge decision in `scripts/__tests__/dependency-automerge.test.mjs`. It
  injects a `forge` double, with no network.
  - **Cases**:
    - in `running` state, the first green eligible PR in `order` is merged, and only one per pass;
    - a red, pending, skipped or missing required check means no merge;
    - a head that moved between the verdict and the merge means no merge, and the pass exits 1;
    - lock-file maintenance waits while another eligible PR is green or pending;
    - unreadable branch protection gives no merge, and one `skipped reason=protection-unreadable`;
    - a dry run writes nothing;
    - a successful merge posts exactly one `merged` record.
  - **Scenarios covered**: US1-AC1, US1-AC2, US1-AC3, US4-AC7.
  - **Verify RED**: `node --test scripts/__tests__/dependency-automerge.test.mjs` → `ERR_MODULE_NOT_FOUND …
    dependency-automerge.mjs`.
- [X] T018 [P] [US1] Test the allowlist-pin rule in `scripts/__tests__/check-allowlist-pins.test.mjs`.
  - **Cases**:
    - an entry whose `image` regex matches a pinned `FROM` line passes;
    - after a re-pin of that `FROM` line it fails, naming the entry's `image` and `id`;
    - with the entry deleted it passes;
    - an entry matching a workflow `image:` line passes.
  - **Scenarios covered**: US1-AC9.
  - **Verify RED**: `node --test scripts/__tests__/check-allowlist-pins.test.mjs` → `ERR_MODULE_NOT_FOUND …
    check-allowlist-pins.mjs`.
- [X] T019 [P] [US1] Write a policy guard on the real files, in
  `scripts/__tests__/dependency-automerge-policy.guard.test.mjs`. It asserts:
  - `.forgejo/dependency-automerge-policy.json` passes the schema;
  - `policyProblems()` reports only the placeholder problems until T092;
  - the account inequalities hold;
  - the self-exclusions are present;
  - `majors` is `"never"`;
  - `order` ends with `lock-file-maintenance`;
  - **no `renovate.json` rule or block sets `automerge: true`**.
  - **Scenarios covered**: US1-AC4, US1-AC6.
  - **Verify RED**: `node --test scripts/__tests__/dependency-automerge-policy.guard.test.mjs` → fails, naming
    `lockFileMaintenance.automerge` and the patch rule in `renovate.json`.
- [X] T020 [P] [US1] Amend the C1 tests in `scripts/__tests__/check-renovate-config.test.mjs` to the new premise:
  - any `automerge: true` fails, `lockFileMaintenance` included;
  - `rebaseWhen` must still be `behind-base-branch`;
  - the message names `.forgejo/dependency-automerge-policy.json`.

  Add one `BREAKS` mutation (`automerge: true` on `lockFileMaintenance`) to the self-test. The old "only patch and
  lock-file" assertions are rewritten, not deleted (FR-005, FR-041).
  - **Scenarios covered**: US1-AC6.
  - **Verify RED**: `node --test --test-name-pattern "C1" scripts/__tests__/check-renovate-config.test.mjs` → fails
    on today's `renovate.json`.
- [X] T021 [P] [US1] Write a controller workflow guard in
  `scripts/__tests__/dependency-automerge-workflow.guard.test.mjs`, per [contracts/workflows.md](contracts/workflows.md).
  It asserts:
  - the triggers are `schedule */30` and dispatch only, with `dryRun` defaulting to true;
  - the runner is `belay`, one at a time, with no cancel;
  - the checkout does not persist credentials;
  - there is no `pnpm install`;
  - `DEP_AUTOMERGE_TOKEN` appears only in the controller step;
  - `--apply` is gated;
  - the digest step is last;
  - **no workflow with a `pull_request` trigger references `DEP_AUTOMERGE_TOKEN`**.
  - **Verify RED**: `node --test scripts/__tests__/dependency-automerge-workflow.guard.test.mjs` → fails with
    `ENOENT … dependency-automerge.yml`.
- [X] T022 [P] [US1] Amend `scripts/__tests__/security-heal.test.mjs` and `security-heal-workflow.guard.test.mjs` to
  assert:
  - no `merge_when_checks_succeed` call is made (the `scheduleMerge` path is gone);
  - the PR body ends with `<!-- security-heal -->`.

  Every existing assertion stays.
  - **Scenarios covered**: US1-AC1 (the heal PR is merged by the controller, not natively).
  - **Verify RED**: `node --test scripts/__tests__/security-heal.test.mjs scripts/__tests__/security-heal-workflow.guard.test.mjs`
    → fails, because `scheduleMerge` is still called and the footer is absent.

### Implementation for User Story 1

- [X] T023 [US1] Implement `preCheck()` and `eligibility()` in `scripts/lib/automerge-policy.mjs`.
  - Follow the path-rule order and eligibility order in [contracts/automerge-policy.md](contracts/automerge-policy.md).
  - Use `pinLineDetectors()` (T011) for `pinOnlyPaths`.
  - Compute `updates` as in `data-model.md` Automatic merge record.`updates`.
  - Return exactly the reasons listed in `data-model.md` Eligibility verdict.`reason`, and no others.
  - **Prerequisite**: T016 RED.
  - **Verify GREEN**: the T016 command passes 0 failures.
  - **Implementation notes (2026-12-14)**:
    - `preCheck` returns one reason beyond data-model.md's list: `unmatched`, for a bot PR whose branch matches no
      eligible entry. The contract already has the controller print such a PR as `unmatched: #<n> <branch>`; it is
      never merged. Flagged at the P1 checkpoint.
    - `eligibility(pr, files, policy)` takes the PR's parsed unified diff (`parseUnifiedDiff`, from GET
      `/pulls/{n}.diff`): Forgejo's `/pulls/{n}/files` carries no patch text, and the pin-only and deletion-only rules
      judge changed lines.
    - The detectors moved to `scripts/lib/pin-line-detectors.mjs` (Node built-ins only), re-exported by
      `check-renovate-config.mjs` as `pinLineDetectors()`: that file imports `yaml`, which the controller's workflow
      does not install. The workflow guard walks the controller's import graph to keep it that way.
- [X] T024 [US1] Add `mergeWhenGreen()` to the new `scripts/dependency-batch.mjs`, as a function only; T078 adds the
  CLI.
  - **Steps**: read the head, require `checkSha(...)` code 0 for `pull_request`, re-read the PR, then merge with
    `--expect-head` and branch deletion through `forge-pr.mjs`'s merge checks. Export it for the controller.
  - **Verify GREEN**: the merge cases of the T017 command pass once T025 exists.
- [X] T025 [US1] Create `scripts/dependency-automerge.mjs`, the controller pass, per
  [contracts/workflows.md](contracts/workflows.md).
  - **Steps implemented in this story**: 1, 2, 7.
  - **Steps left as no-op hooks for later stories**: 3–6.
  - **Configuration**: the token comes from the env `DEP_AUTOMERGE_TOKEN`, never argv, and arguments go through
    `argv-contract.mjs` (`--apply`, `--dry-run`).
  - **Selftest**: `--selftest` exercises one refused and one merged decision against an in-memory forge.
  - **Unmatched PRs**: an open PR by `accounts.dependencyBot` whose branch matches no `eligible[]` entry is printed as
    `unmatched: #<n> <branch>`. It is never merged. A wrong branch pattern therefore shows up in the dry run (T093).
  - **Prerequisite**: T017 RED.
  - **Verify GREEN**: `node --test scripts/__tests__/dependency-automerge.test.mjs` → 0 failures.
- [X] T026 [US1] Create `.forgejo/workflows/dependency-automerge.yml` per
  [contracts/workflows.md](contracts/workflows.md).
  - Pin actions and Node exactly as the other workflows do.
  - Wrap steps in `scripts/ci-log-step.sh`.
  - **Prerequisite**: T021 RED.
  - **Verify GREEN**: `node --test scripts/__tests__/dependency-automerge-workflow.guard.test.mjs
    scripts/__tests__/workflow-pins.guard.test.mjs` → 0 failures.
- [X] T027 [US1] Create `scripts/check-allowlist-pins.mjs` (R9) and add `node scripts/check-allowlist-pins.mjs` to the
  `lint` target in `scripts/project.json`.
  - **Prerequisite**: T018 RED.
  - **Verify GREEN**: the T018 command passes. `node scripts/check-allowlist-pins.mjs` exits 0 on the tree: the one
    entry matches the pinned `node:26-bookworm` digest.
  - **Also**: `node scripts/dependency-automerge.mjs --selftest` joined the `lint` target (plan.md lists the new
    self-tests there).
- [X] T028 [US1] Edit `renovate.json` so no rule sets `automerge`:
  - remove `lockFileMaintenance.automerge`;
  - remove the bare-patch automerge rule;
  - keep `rebaseWhen`;
  - update the top-level `description` to name the policy and ADR-0009.

  Amend C1 in `scripts/check-renovate-config.mjs` to the new premise.
  - **Prerequisite**: T019 and T020 RED.
  - **Verify GREEN**: `node --test scripts/__tests__/dependency-automerge-policy.guard.test.mjs
    scripts/__tests__/check-renovate-config.test.mjs` → 0 failures, and `node scripts/check-renovate-config.mjs
    --selftest` reports the new C1 break.
- [X] T029 [US1] In `scripts/security-heal.mjs`:
  - delete `scheduleMerge` and its call;
  - end the PR body with `<!-- security-heal -->`;
  - update the file header and the `security-heal.yml` header comment to say the controller merges the PR.
  - **Prerequisite**: T022 RED.
  - **Verify GREEN**: the T022 command passes 0 failures.
- [X] T030 [US1] Write `docs/decisions/ADR-0009-dependency-updates-merge-under-a-written-policy.md` (FR-006). Use the
  format of ADR-0007, and include:
  - the policy, and why it is acceptable for a repository whose merges are releases;
  - that digest pins merge without a cooling-off period;
  - the separate merging account and the stop rule;
  - what it supersedes in ADR-0007: Forgejo native auto-merge, the patch-only boundary, and the heal's scheduled
    merge.

  Add a "Superseded in part by ADR-0009" line to ADR-0007, and an index entry in `docs/decisions/README.md`.
  - **Approved by**: the maintainer's spec approval (proposal #147). Cite it.
  - **Done when**: the ADR exists, and ADR-0007 and the README link to it.

  - **Pulled forward from T087/T088 (2026-12-14)**, because V17 fails the moment the ADR sources change: the
    ADR-0007 openwiki page (superseded-in-part note), `openwiki/process/decision-records.md` (fingerprint only), a new
    `openwiki/decisions/adr-0009-…` concept page with its `openwiki/decisions/index.md` entry, and the AGENTS.md
    index line. T087/T088 still own the remaining pages.
  - **Pulled forward from T081**: the controller job publishes failure digests, so `registry-retention.mjs` refused
    the 275 floor at once. It is 300 now (25 × 12, naming `dependency-automerge`); T081 raises it to 325 with
    `advisory-check`. `docs/runbooks/ci.md` still says 275 until T083.
**Checkpoint**: the US1 tests pass. `pnpm nx run scripts:test --output-style=static` passes.

---

## Phase 4: User Story 2: automatic merging can be paused, and stops when `main` goes red (P1)

**Goal**: one label pauses merging. A failed `main` run after an automatic merge stops it until `main` passes. The
state is visible on the ledger issue.

**Independent test**: with forge doubles, check each of these:

- paused means no merge;
- the stop rule applies after a failed `main-run`, and clears after a pass;
- an in-flight run means waiting;
- a cancelled run is followed to its descendant;
- a missing record halts merging.

### Tests for User Story 2

- [X] T031 [P] [US2] Test the merging state in `scripts/__tests__/dependency-automerge.test.mjs`, with
  `describe('merging state')`.
  - **Cases**:
    - `deriveState()` follows the precedence in `data-model.md` Merging state, from `off` through `running`;
    - each change of state posts one `skipped` record, and no second record for the same state;
    - `paused` means no merge, while label reconciliation still runs;
    - a person's hand merge while paused is not touched.
  - **Scenarios covered**: US2-AC1, US2-AC2, US2-AC5.
  - **Verify RED**: `node --test --test-name-pattern "merging state" scripts/__tests__/dependency-automerge.test.mjs`
    → fails with `deriveState is not a function`.
- [X] T032 [P] [US2] Test the stop rule in `scripts/__tests__/dependency-automerge.test.mjs`, with
  `describe('stop rule')`.
  - **Cases**:
    - a `merged` record with a failed push run on its merge sha gives a `main-run outcome=failed` record, the label
      `automerge/stopped`, and a non-zero report;
    - the next pass does not merge;
    - a later passing `main` run clears the label;
    - a pending run means waiting, with no merge;
    - a cancelled run is followed to the newest descendant `main` commit (R7);
    - a forged `main-run outcome=passed` from another author leaves the state `stopped`.
  - **Scenarios covered**: US2-AC3, US2-AC4, US2-AC6, US8-AC6.
  - **Verify RED**: `node --test --test-name-pattern "stop rule" scripts/__tests__/dependency-automerge.test.mjs`
    → fails, because `main-run` handling is a no-op.
- [X] T033 [P] [US2] Test the back-fill in `scripts/__tests__/dependency-automerge.test.mjs`, with
  `describe('missing record')`.
  - **Cases**:
    - a PR merged by `accounts.automerge` with no `merged` record is back-filled once, idempotently;
    - a failed back-fill posts `missing-record` and merges nothing, and the pass exits 1;
    - the merge is never repeated.
  - **Scenarios covered**: edge case "record cannot be written" (FR-032).
  - **Verify RED**: `node --test --test-name-pattern "missing record" scripts/__tests__/dependency-automerge.test.mjs`
    → fails.

### Implementation for User Story 2

- [X] T034 [US2] Implement `deriveState()`, the `skipped` records, controller step 3 (back-fill) and step 4 (settle
  `main-run`, set and clear `automerge/stopped`) in `scripts/dependency-automerge.mjs`. Use `checkSha({event:'push'})`
  for `main`, and follow `data-model.md` Merging state.
  - **Prerequisite**: T031–T033 RED.
  - **Verify GREEN**: `node --test scripts/__tests__/dependency-automerge.test.mjs` → 0 failures.
- [X] T035 [P] [US2] Test the three new labels in `scripts/__tests__/backlog.test.mjs`. `setup-labels` creates
  `automerge/paused`, `automerge/stopped` and `automerge/non-bot-work`, each once, and a re-run creates nothing new.
  - **Scenarios covered**: US2-AC1 (pause is one label), US2-AC5 (the state is visible), US7-AC1 (the non-bot label
    exists).
  - **Verify RED**: `node --test --test-name-pattern "setup-labels" scripts/__tests__/backlog.test.mjs` → fails; the
    three labels are absent from the taxonomy.
- [X] T036 [US2] Add the three labels to the taxonomy that `backlog.mjs setup-labels` creates, in `scripts/backlog.mjs`.
  - **Prerequisite**: T035 RED.
  - **Verify GREEN**: the T035 command passes 0 failures, and `node --test scripts/__tests__/backlog.test.mjs` passes in
    full.

**Checkpoint**: the US1 and US2 tests pass.

---

## Phase 5: User Story 3: only the dependency bot's own PRs are eligible (P1)

**Goal**: eligibility rests on the author named in the settings. Each account is named once, and the bot token's
identity is checked before Renovate runs.

**Independent test**: a look-alike PR from the owner is refused. Renaming an account in the policy changes who is
trusted, with no other edit. The preflight fails on a wrong identity.

### Tests for User Story 3

- [X] T037 [P] [US3] Test the look-alike and renaming cases in `scripts/__tests__/automerge-policy.test.mjs`.
  - **Cases**:
    - an owner-authored PR with the bot footer, a `renovate/…` branch and a valid table is `author`;
    - a bot-authored PR without the footer is `footer`;
    - changing `accounts.dependencyBot` in a fixture policy changes the trusted author, and nothing else is needed.
  - **Scenarios covered**: US3-AC1, US3-AC2, US3-AC4.
  - **Verify RED**: a mutation RED. Temporarily change `preCheck` to accept the footer without checking the author,
    and see `author` assertions fail. Revert, and the test passes.
- [X] T038 [P] [US3] Test the identity preflight in `scripts/__tests__/check-renovate-config.test.mjs`:
  `--preflight` fails with
  `✗ RENOVATE_TOKEN belongs to <login>, not the dependency bot account <name>` when `GET /user` returns another login,
  and passes when it matches. The empty and refused token paths are unchanged.
  - **Scenarios covered**: US3-AC6.
  - **Verify RED**: `node --test --test-name-pattern "preflight" scripts/__tests__/check-renovate-config.test.mjs`
    → fails, because no identity comparison exists.
- [X] T039 [P] [US3] Write an account-names guard in `scripts/__tests__/dependency-automerge-policy.guard.test.mjs`. No
  literal `belay-renovate` or `belay-automerge` may appear in `scripts/**/*.mjs` outside the tests, except where the
  policy is read.
  - **Scenarios covered**: US3-AC3.
  - **Verify RED**: the guard fails, naming `scripts/security-heal.mjs:53` (`BOT='belay-renovate'`).

### Implementation for User Story 3

- [X] T040 [US3] Read `accounts.dependencyBot` in `check-renovate-config.mjs --preflight`, and compare it with the
  `GET /user` login.
  - **Prerequisite**: T038 RED.
  - **Verify GREEN**: the T038 command passes.
- [X] T041 [US3] Replace `BOT` in `scripts/security-heal.mjs` with `accounts.securityHeal` from the policy. The heal
  commit identity is unchanged.
  - **Prerequisite**: T039 RED.
  - **Verify GREEN**: `node --test scripts/__tests__/dependency-automerge-policy.guard.test.mjs
    scripts/__tests__/security-heal.test.mjs` → 0 failures.
- [X] T042 [US3] Verify GREEN for T037 and T039, with `preCheck()` in `scripts/lib/automerge-policy.mjs` as T023 left
  it.
  - **Expected**: no code change. If T037 fails, the author check in T023 was incomplete. Fix it there, and record the
    gap here.
  - **Verify GREEN**: `node --test scripts/__tests__/automerge-policy.test.mjs` → 0 failures.

> **Note (P1 checkpoint, owner's decision)**: `.forgejo/workflows/dependency-automerge.yml` moved from `neverAutomerge`
> to `pinOnlyPaths` (via `PIN_ONLY_SELF_EXCLUSIONS`), so action-pin PRs that touch it stay eligible. The extra
> `unmatched` reason (a bot branch no entry covers) stays.

**Checkpoint (P1 complete)**: Stories 1–3 pass together. This is the MVP: safe automatic merging under a written
policy. It may ship before P2/P3 only if the PR batching rule allows, and `renovate.json` (T028) and the controller
(T025, T026) must land together.

---

## Phase 6: User Story 4: a few grouped PRs in a written order (P2)

**Goal**: a pin group, a patch and minor group, the lockstep groups and the lock file, at most 5 a window, created
and merged in the policy's order, with the lock file last.

**Independent test**: `check-renovate-config.mjs` passes on the new `renovate.json`, and every new rule's self-test
break is reported. The live window count is checked in T094.

### Tests for User Story 4

- [X] T043 [P] [US4] Amend the C4 and C10 tests, and add C12, in `scripts/__tests__/check-renovate-config.test.mjs`,
  per [contracts/renovate-config-rules.md](contracts/renovate-config-rules.md).
  - **C4**: `prHourlyLimit` equals `routineCap`; `prPriority` follows `order`, with `lockFileMaintenance` lowest; the
    group rules come before every hold and approval rule.
  - **C10**: the `pin group` never matches a lockstep member; every digest update is in `pin group`.
  - **C12**: groups and eligible ids agree.

  Each new assertion gets a self-test `BREAKS` mutation.

  Add a **hold-one-member** case. A fixture `renovate.json` adds a C7-valid hold (`Why:`, `item #N`, `Re-check:`),
  placed after the group rules, for one npm package in `patch and minor` and one action in `pin group`. C4, C7, C10
  and C12 still pass, and the held package no longer matches the group (last match wins).
  - **Scenarios covered**: US4-AC1, US4-AC2, US4-AC3, US4-AC4, US4-AC5 (holding back a member), US4-AC6, US4-AC7.
  - **Verify RED**: `node --test --test-name-pattern "C4|C10|C12" scripts/__tests__/check-renovate-config.test.mjs`
    → fails on today's `renovate.json` (`prHourlyLimit 4`, lock files first, no `pin group`).
- [X] T044 [P] [US4] Test the merge order in `scripts/__tests__/dependency-automerge.test.mjs`. With PRs green for
  `patch-and-minor`, `pin-group` and `lock-file-maintenance`, successive passes merge them in exactly the order
  `pin-group`, `patch-and-minor`, `lock-file-maintenance`. The order is read from `order[]`, never hard-coded.
  - **Scenarios covered**: US4-AC7.
  - **Verify RED**: a mutation RED. Sort by PR number instead of `orderIndex`, see the failure, and revert.

### Implementation for User Story 4

- [X] T045 [US4] Restructure `renovate.json`'s `packageRules` (R8):
  - add the `pin group` and `patch and minor` group rules before every hold and approval rule;
  - remove the `docker base images` and `docker digest pins` groups;
  - keep the lockstep groups;
  - set `prHourlyLimit` to 5;
  - reverse `prPriority` to match `order`, with lock files lowest;
  - keep the `timestamp-optional` digest rules and the `postUpgradeTasks`.

  Update rule descriptions so none claims "lock files first".
  - **Prerequisite**: T043 RED.
  - **Verify GREEN**: once T046 is done, the T043 command passes.
- [X] T046 [US4] Implement the C4, C10 and C12 changes in `scripts/check-renovate-config.mjs`, reading the policy
  through `loadPolicy()`. `prHourlyLimit` must equal `data-model.md` Auto-merge policy.`routineCap`, and `prPriority`
  must follow Auto-merge policy.`order`. Update `specs/011-renovate-dependency-bot/contracts/renovate-config.md`'s rule table with an
  "amended 2026-12, feature 026" note on C1, C4, C7, C8, C10 and C12.
  - **Verify GREEN**: `node --test scripts/__tests__/check-renovate-config.test.mjs` → 0 failures.
    `node scripts/check-renovate-config.mjs` exits 0. `--selftest` reports every break.
- [X] T047 [US4] Verify GREEN for T044, with `scripts/dependency-automerge.mjs` as T025 left it. T025 already sorts
  by `orderIndex` and holds lock-file maintenance back (T017's case).
  - **Expected**: no code change. If T044 fails, fix the sort in T025's code and record the gap here.
  - **Verify GREEN**: `node --test scripts/__tests__/dependency-automerge.test.mjs` → 0 failures.

> **Notes (implementation)**:
> - C10 and C12 judge what an update *resolves* to (`resolveDep()`: rules in order, last match wins), not rule shapes.
> - The pin group is two rules: versions (lockstep members negated) before the lockstep groups, digests after them, so
>   the node image's digest lands in the pin group (R8 trap).
> - `renovate` (its pin is in `scripts/check-renovate-config.mjs`, never-automerge) is excluded from the pin group, and
>   C12 fails any never-automerge-file pin that resolves to an eligible group.
> - Lock-file maintenance is `prPriority: -1`, below Renovate's default 0.
> - The C8 row of the 011 contract carries its amendment note (T060, done).

**Checkpoint**: the US4 tests pass. Grouping counts are confirmed live in T094.

---

## Phase 7: User Story 5: a failed batch recovers by itself (P2)

**Goal**: a measured transient failure is retried once. A shared failure is re-requested once it is fixed on `main`.
Judgement stays with a person.

**Independent test**: with forge doubles, check each of these:

- an `advisory-source-unreachable` digest from `ciDigest` earns one retry;
- an unclassified failure earns none;
- a second failure earns none;
- a shared failure re-requests once its context passes on `main`;
- nothing loops.

### Tests for User Story 5

- [X] T048 [P] [US5] Test `scripts/__tests__/failure-cause.test.mjs`.
  - **Cases**:
    - the signature table's only entry is `advisory-source-unreachable`, matched on the `scanner-retry.mjs` message
      and step;
    - `not-change` only when every failing required job matches;
    - an unclassified job, a missing digest, or a digest from another author gives `change`;
    - a digest for an older head is ignored.
  - **Fields**: `data-model.md` Failure cause (`id`, `step`, `logTail`, `measured`, `caused`).
  - **Scenarios covered**: US5-AC1, US5-AC3, US8-AC3.
  - **Verify RED**: `node --test scripts/__tests__/failure-cause.test.mjs` → `ERR_MODULE_NOT_FOUND`.
- [X] T049 [P] [US5] Test `scripts/__tests__/renovate-dashboard.test.mjs` (`tickCheckbox`).
  - **Cases**:
    - it re-reads the live body;
    - it refuses when the box occurs 0 or 2 times;
    - it reports a box already ticked as done, without writing;
    - the new body differs by exactly one character.
  - **Scenarios covered**: US5-AC4, US9-AC4.
  - **Verify RED**: `node --test scripts/__tests__/renovate-dashboard.test.mjs` → `ERR_MODULE_NOT_FOUND`.
- [X] T050 [P] [US5] Test `scripts/__tests__/automerge-recovery.test.mjs` (`sharedFailures`, `reRequest`).
  - **Cases**:
    - 2 of 3 PRs failing one context is shared, and 1 of 3 is not;
    - recorded once;
    - re-requested only after that context passes on `main`, or `dependency-advisories` turns from failure to
      success;
    - no re-request without a fix;
    - one `re-requested` record per `(cause, branch, updates)`.
  - **Fields**: `data-model.md` Shared failure (`context`, `prs`, `since`).
  - **Scenarios covered**: US5-AC4, US5-AC5.
  - **Verify RED**: `node --test scripts/__tests__/automerge-recovery.test.mjs` → `ERR_MODULE_NOT_FOUND`.
- [X] T051 [P] [US5] Test retry in `scripts/__tests__/dependency-automerge.test.mjs`, with `describe('recovery')`.
  - **Cases**:
    - one `rebase-branch=` tick plus one live `renovate.yml` dispatch, at most one dispatch per pass;
    - a `retried` record keyed `(pr, branch, updates, cause)`;
    - a second failure is reported, not retried;
    - an eligible PR that is behind gets a `rebased` tick, at most 3 per `(pr, updates)`.
  - **Scenarios covered**: US5-AC1, US5-AC2.
  - **Verify RED**: `node --test --test-name-pattern "recovery" scripts/__tests__/dependency-automerge.test.mjs`
    → fails, because step 6 is a no-op.

### Implementation for User Story 5

- [X] T052 [P] [US5] Create `scripts/lib/failure-cause.mjs` (port of MCM; R11), with `usableDigests()` enforcing
  `accounts.ciDigest`. Signatures carry `data-model.md` Failure cause.`id`, `.step`, `.logTail` and `.measured`, and the
  verdict carries Failure cause.`caused` (`change` or `not-change`). The `measured` field links the BELAY run where the signature was seen, or cites
  `scanner-retry.mjs`'s message source.
  - **Verify GREEN**: the T048 command passes.
- [X] T053 [P] [US5] Create `scripts/lib/renovate-dashboard.mjs` (`tickCheckbox`, `findBoxes`).
  - **Verify GREEN**: the T049 command passes.
- [X] T054 [P] [US5] Create `scripts/lib/automerge-recovery.mjs` (port of MCM; R12). It returns `data-model.md` Shared
  failure.`context`, `.prs` and `.since`, with the threshold the data model states.
  - **Verify GREEN**: the T050 command passes.
- [X] T055 [US5] Wire controller step 6 (recovery) in `scripts/dependency-automerge.mjs`. The dispatch goes through
  `forge-pr.mjs`'s dispatch function with `dryRun=false`, under `DEP_AUTOMERGE_TOKEN`.
  - **Verify GREEN**: `node --test scripts/__tests__/dependency-automerge.test.mjs` → 0 failures.

> **Notes (implementation)**:
> - Live protection on `main` has `block_on_outdated_branch: true` (read 2026-12-14). So a PR is **behind** when its
>   `merge_base` is not main's head: step 7 never merges it, the lock file waits for it, and step 6 rebases the next
>   such PR in order (once per head, at most 3 per update set).
> - Recovery runs while running or waiting, not while paused or stopped (main itself is broken then).
> - The signature's steps are `sast-static-scan` (guardrails) and `advisory-check`: Phase 8's advisory job must wrap its
>   scan as `ci-log-step.sh advisory-check`, or a transport failure there is never classified.
> - `shared-failure` records carry the advisory state at detection (`state`); `rebased` carries `branch` and `updates`.
> - The live dispatch sends `inputs: {dryRun: 'false'}` as MCM did; T094 confirms the run's `renovate/mode` reads LIVE.
> - A recovery error (a refused tick or dispatch) exits 1 having merged nothing.

**Checkpoint**: the US5 tests pass.

---

## Phase 8: User Story 6: repo-wide breakage shows on `main` first (P2)

**Goal**: the repo-wide check runs before every bot run, each unfixable advisory gets one backlog item, uncapped
overrides fail, and checksum coverage matches. In this feature the spec's "repo-wide check" **is** the advisory check
(`dependency-advisories`); research R13 explains why.

**Independent test**: the unit tests for each part pass. Live, `dependency-advisories` is on `main` before the window
(T094).

### Tests for User Story 6

- [X] T056 [P] [US6] Test `scripts/__tests__/dependency-advisory-check.test.mjs`. It injects the scan and the
  status-poster.
  - **Cases**:
    - findings give the status `failure` and `verdict=fail findings=n`;
    - a clean scan gives `success`;
    - a transport error from `scanner-retry` gives `error` and `verdict=unable`, never `success`;
    - the status is posted with `GITHUB_TOKEN`;
    - the job files no backlog item.
  - **Fields**: `data-model.md` Advisory check result (`state`).
  - **Scenarios covered**: US6-AC1, US6-AC6, edge case "advisory source unreachable".
  - **Verify RED**: `node --test scripts/__tests__/dependency-advisory-check.test.mjs` → `ERR_MODULE_NOT_FOUND`.
- [X] T057 [P] [US6] Amend `scripts/__tests__/renovate-workflow.guard.test.mjs`. It asserts:
  - the job `advisory-check` exists on the `belay` runner;
  - the `renovate` job has `needs: advisory-check` and `if: ${{ !cancelled() }}`;
  - the status is posted with `GITHUB_TOKEN`;
  - `dependency-advisories` matches none of `REQUIRED_CONTEXT_GLOBS` or the documented required contexts.

  Every existing assertion stays.
  - **Scenarios covered**: US6-AC5, US6-AC6.
  - **Verify RED**: `node --test scripts/__tests__/renovate-workflow.guard.test.mjs` → fails, because there is no
    `advisory-check` job.
- [X] T058 [P] [US6] Amend `scripts/__tests__/security-heal.test.mjs`.
  - **Cases**:
    - two unfixable advisories give two backlog items, each titled with its advisory id;
    - a later day with the same advisory creates nothing new;
    - a scan exception gives the verdict `unable to check` and files nothing;
    - the umbrella `ISSUE_TITLE` is no longer created.
  - **Fields**: `data-model.md` Per-advisory backlog item.
  - **Scenarios covered**: US6-AC2, US6-AC3, US6-AC4.
  - **Verify RED**: `node --test --test-name-pattern "advisory item|unable to check" scripts/__tests__/security-heal.test.mjs`
    → fails.
- [X] T059 [P] [US6] Amend `scripts/__tests__/check-override-consistency.test.mjs`.
  - **Cases**:
    - an uncapped value fails, naming the override, unless it is in `override-cap-exemptions.yaml` with a valid
      reason;
    - a stale exemption fails;
    - an exact pin passes;
    - the three real overrides pass.
  - **Fields**: `data-model.md` Override cap exemption (`key`, `reason`, `reviewed`, `owner`).
  - **Scenarios covered**: US6-AC7, US6-AC8.
  - **Verify RED**: `node --test scripts/__tests__/check-override-consistency.test.mjs` → fails on the exemption
    cases.
- [X] T060 [P] [US6] Amend the C8 tests in `scripts/__tests__/check-renovate-config.test.mjs`.
  - **Cases**:
    - a `*_SHA256` constant in a fixture script with no `CHECKSUM_PAIRS` entry fails, naming the tool;
    - a pair whose constant is missing fails;
    - the real tree passes.

  Add a self-test break for each.
  - **Scenarios covered**: US6-AC9.
  - **Verify RED**: `node --test --test-name-pattern "C8" scripts/__tests__/check-renovate-config.test.mjs` → fails.

### Implementation for User Story 6

- [X] T061 [P] [US6] Create `scripts/dependency-advisory-check.mjs`. It runs `sast-scan.mjs --scope full --only` with
  the SCA audit scanners the SAST config enables, then `check-sast-findings.mjs`, and posts `dependency-advisories`.
  The status takes only the values in `data-model.md` Advisory check result.`state` (`success`, `failure`, `error`).
  - **Verify GREEN**: the T056 command passes.
- [X] T062 [US6] Add the `advisory-check` job to `.forgejo/workflows/renovate.yml`, and `needs`/`if` to the `renovate`
  job, per [contracts/workflows.md](contracts/workflows.md). Update the header comment.
  - **Verify GREEN**: `node --test scripts/__tests__/renovate-workflow.guard.test.mjs
    scripts/__tests__/workflow-deps-installed.guard.test.mjs` → 0 failures.
- [X] T063 [US6] Change `reportHuman` in `scripts/security-heal.mjs` to file one backlog item per advisory id. Search
  the open items for the id; otherwise create the item through `backlog.mjs`'s create function, labelled `type/bug`
  and `priority/p1`, as `data-model.md` Per-advisory backlog item defines (title carries the id, dedupe among open
  items). Also make the verdict read `unable to check` when the scan throws. Remove `ISSUE_TITLE`.
  - **Verify GREEN**: `node --test scripts/__tests__/security-heal.test.mjs` → 0 failures.
- [X] T064 [P] [US6] Make an uncapped override a failure in `scripts/check-override-consistency.mjs`, honouring
  exemptions. Each exemption is validated against `data-model.md` Override cap exemption.`key`, `.reason` (at least 20
  characters), `.reviewed` (YYYY-MM-DD) and `.owner`. Create `security/dependencies/override-cap-exemptions.yaml`, empty,
  with a header explaining each field.
  - **Verify GREEN**: the T059 command passes. `node scripts/check-override-consistency.mjs` exits 0.
- [X] T065 [P] [US6] Add the parity check to C8 in `scripts/check-renovate-config.mjs`.
  - **Verify GREEN**: the T060 command passes. `node scripts/check-renovate-config.mjs` exits 0.

**Checkpoint**: the US6 tests pass.

---

## Phase 9: User Story 7: a person's fix on a bot PR survives and still merges (P2)

**Goal**: a bot PR with non-bot commits is labelled, never rebuilt, and still merges when green.

**Independent test**: with forge doubles, check each of these:

- a person's commit adds the label;
- the label comes back after a person removes it;
- it is removed when no such commit remains;
- such a PR gets no ticks when behind and is reported;
- it merges when green;
- `security-heal` does not force-push over it.

### Tests for User Story 7

- [X] T066 [P] [US7] Test `scripts/__tests__/non-bot-work.test.mjs` (`carriesNonBotWork`, `reconcileLabel`).
  - **Cases**:
    - a non-bot author or committer login counts, and a null login counts as non-bot;
    - all-bot commits give no label;
    - the label is added, removed, and restored after a hand removal;
    - only bot PRs are touched.
  - **Fields**: `data-model.md` Bot PR carrying non-bot work.
  - **Scenarios covered**: US7-AC1, US7-AC4, US7-AC5.
  - **Verify RED**: `node --test scripts/__tests__/non-bot-work.test.mjs` → `ERR_MODULE_NOT_FOUND`.
- [X] T067 [P] [US7] Test withholding in `scripts/__tests__/dependency-automerge.test.mjs`, with
  `describe('non-bot work')`.
  - **Cases**:
    - a labelled PR that is behind or conflicting gets no `rebase-branch=` tick, no retry and no re-request, and is
      reported as needing a person;
    - green, it merges;
    - an unlabelled bot PR that is behind is still rebased.
  - **Scenarios covered**: US7-AC2, US7-AC3, US7-AC6.
  - **Verify RED**: `node --test --test-name-pattern "non-bot work" scripts/__tests__/dependency-automerge.test.mjs`
    → fails.
- [X] T068 [P] [US7] Test in `scripts/__tests__/security-heal.test.mjs` that, when `security-heal/sca`'s existing PR
  has a commit not by `accounts.securityHeal`:
  - no push happens;
  - the verdict reads `left alone: carries non-bot work`.
  - **Scenarios covered**: US7-AC2 (research R10).
  - **Verify RED**: `node --test --test-name-pattern "non-bot" scripts/__tests__/security-heal.test.mjs` → fails,
    because `pushAsBot` force-pushes.

### Implementation for User Story 7

- [X] T069 [P] [US7] Create `scripts/lib/non-bot-work.mjs`, implementing `data-model.md` Bot PR carrying non-bot work:
  an author or committer login other than `accounts.dependencyBot` counts, and so does a null login. The label is the
  state.
  - **Verify GREEN**: the T066 command passes.
- [X] T070 [US7] Wire controller step 5 (reconcile labels) in `scripts/dependency-automerge.mjs`, and withhold ticks
  in step 6.
  - **Verify GREEN**: `node --test scripts/__tests__/dependency-automerge.test.mjs` → 0 failures.
- [X] T071 [US7] Add the non-bot guard before `pushAsBot` in `scripts/security-heal.mjs`.
  - **Verify GREEN**: `node --test scripts/__tests__/security-heal.test.mjs` → 0 failures.

**Checkpoint**: the US7 tests pass.

---

## Phase 10: User Story 8: only the right account's records count (P3)

**Goal**: health reports, digests and ledger records count only from the account whose job they are. Ignored records
are listed.

**Independent test**: forged records of each kind change no decision, and are collected for the report.

### Tests for User Story 8

- [X] T072 [P] [US8] Amend `scripts/__tests__/renovate-health.test.mjs`.
  - **Cases**:
    - a marker-carrying comment by an account other than `accounts.ciDigest` does not count for `judgeFreshness`;
    - a tracking issue created by another author is not selected;
    - forged report, digest and ledger comments are all collected into `ignored[]` with links.
  - **Scenarios covered**: US8-AC4, US8-AC5.
  - **Verify RED**: `node --test --test-name-pattern "freshness|ignored" scripts/__tests__/renovate-health.test.mjs`
    → fails, because any author counts today.
- [X] T073 [P] [US8] A mutation RED for the trust already built in T009, T034 and T052. Remove the author filter from
  `readRecords` and from `usableDigests`, one at a time. Each time, the US8-AC1, US8-AC3 and US8-AC6 cases in
  `automerge-ledger.test.mjs`, `failure-cause.test.mjs` and `dependency-automerge.test.mjs` must fail. Revert after
  each.
  - **Done when**: both mutations went red, and both were reverted. Record the failing test names here.
  - **Recorded 2026-12-14**:
    - The existing controller US8-AC6 test could not see mutation 1: its state comes from the `automerge/stopped` label,
      which no record can move. A variant was added in which a forged `main-run passed` would settle an unjudged merge.
    - Mutation 1 (`readRecords` trusts every author): 5 failed. Ledger tests: "a valid trailer from another author is
      ignored, with its link and author", "a comment with no user is ignored, never trusted", "a record from another
      author never satisfies a key", and "US2-AC6: a person quoting a genuine record is ignored, and the genuine record
      counts once". Controller test: "US8-AC6: a forged main-run passed, posted before the controller judged the merge,
      does not settle it". Reverted.
    - Mutation 2 (`usableDigests` trusts every author): 2 failed. "a digest from another author is ignored, and listed
      with its link" (`failure-cause.test.mjs`), and "a matching digest posted by another account earns no retry
      (US8-AC3)" (`dependency-automerge.test.mjs`). Reverted.

### Implementation for User Story 8

- [X] T074 [US8] Add the author checks to `judgeFreshness` and to tracking-issue selection, and add a
  `collectIgnored()` that reads the ledger, digest and report markers, in `scripts/renovate-health.mjs`, using
  `accounts` from the policy.
  - **Verify GREEN**: `node --test scripts/__tests__/renovate-health.test.mjs` → 0 failures.

**Checkpoint**: the US8 tests pass.

---

## Phase 11: User Story 9: permanent, honest batch helpers (P3)

**Goal**: one CLI for select, merge and wait, with exit codes 0, 1, 2 and 3. It is safe to re-run.

**Independent test**: each command's success, failure and timeout cases pass.

### Tests for User Story 9

- [X] T075 [P] [US9] Test `scripts/__tests__/dependency-batch.test.mjs`, per
  [contracts/dependency-batch-cli.md](contracts/dependency-batch-cli.md).
  - **Cases for each of `select-waiting`, `merge-when-green` and `wait-for-main`**: success (0), failure (1), usage
    (2) and timeout (3).
  - **Specific cases**:
    - `merge-when-green` on a closed or unmergeable PR exits 1 with `outcome=nothing-merged`;
    - an already-merged PR at the expected head exits 0 with `already-merged`;
    - a re-run after an interruption ticks or merges nothing twice;
    - `select-waiting` never ticks `pending-approval` and skips labelled PRs;
    - the last line matches `^outcome=\S+ reason=`.
  - **Scenarios covered**: US9-AC1 to US9-AC5.
  - **Verify RED**: `node --test scripts/__tests__/dependency-batch.test.mjs` → fails with
    `no such command: select-waiting`.

### Implementation for User Story 9

- [X] T076 [US9] Add `selectWaiting()`, using `renovate-dashboard.mjs`, and `waitForMain()`, using `checkSha` push
  and the cancelled-run follow from R7, to `scripts/dependency-batch.mjs`.
  - **Verify GREEN**: the function cases of the T075 command pass.
- [X] T077 [US9] Make the controller import `selectWaiting`, `mergeWhenGreen` and `waitForMain` from
  `dependency-batch.mjs`, so there is one implementation (FR-034). Remove any duplicates.
  - **Verify GREEN**: `node --test scripts/__tests__/dependency-automerge.test.mjs` → 0 failures.
- [X] T078 [US9] Add the CLI to `scripts/dependency-batch.mjs`: argv via `argv-contract.mjs`, the exit codes, the last
  line, and `--help`.
  - **Verify GREEN**: `node --test scripts/__tests__/dependency-batch.test.mjs` → 0 failures.

> **Implementation notes (Phase 11)**:
> - `select-waiting` never waits, so it has no timeout row: `--timeout` is refused for it as a usage error (exit 2), and
>   that test stands in for the row. A dry run writes nothing and exits 1 (`failed`, "dry run: nothing ticked"), as
>   `merge-when-green --dry-run` does, so a dry run never reads as achieved.
> - The controller imports `mergeWhenGreen` and `waitForMain` (single-shot, `timeoutSeconds: 0`, for the stop rule). It
>   does not import `selectWaiting`, because it never ticks a waiting box. Its own ticks are rebase ticks, made through
>   `tickCheckbox` in `lib/renovate-dashboard.mjs`, which is the same function `selectWaiting` uses. So each behaviour
>   still has one implementation (FR-034).
> - The CLI's io is the controller's `makeControllerIo`, loaded lazily, so the two paths read the forge the same way.

**Checkpoint**: the US9 tests pass.

---

## Phase 12: User Story 10: the weekly report tells the week's story (P3)

**Goal**: the report adds the shared failure, the waiting trend, the advisory result, merges with outcomes, the
state, the cap, the ignored records and the non-bot work. A healthy week stays at 4 lines or fewer.

**Independent test**: report fixtures render the lines in [contracts/weekly-report.md](contracts/weekly-report.md).

### Tests for User Story 10

- [X] T079 [P] [US10] Amend `scripts/__tests__/renovate-health.test.mjs` with `describe('week story')`.
  - **Cases**:
    - a shared failure is listed first, naming the context;
    - the waiting count with `+k`, `−k` or `=` comes from the prior trusted trailer, or `no previous report`;
    - the advisory check reads `passed`, `failed (n findings)` or `not available`, and is never a pass when absent;
    - merged PRs are listed with their `main run` outcome;
    - the paused or stopped state is shown with its duration;
    - `routine n/5`, with `exceeded:` when over;
    - both always-present sections read `none` or list items;
    - a healthy week is 4 lines or fewer;
    - the trailer `<!-- renovate-health: waiting=… routine=… -->` is present;
    - the existing `lock file starved` finding is still produced.
  - **Scenarios covered**: US10-AC1 to US10-AC6, US4-AC8, US6-AC6.
  - **Verify RED**: `node --test --test-name-pattern "week story" scripts/__tests__/renovate-health.test.mjs` → fails.

### Implementation for User Story 10

- [X] T080 [US10] Extend `readFacts` and `buildReport` in `scripts/renovate-health.mjs`.
  - **New inputs**: the policy, the ledger (via `readRecords` with `accounts.automerge`), `sharedFailures()`, the
    dashboard's waiting count, `dependency-advisories` on the window's `main` sha, and non-bot labels.
  - **Also**: update `--selftest` with one healthy and one finding-rich fixture.
  - **Verify GREEN**: `node --test scripts/__tests__/renovate-health.test.mjs` → 0 failures.
    `node scripts/renovate-health.mjs --selftest` exits 0.

**Checkpoint**: all stories pass. `pnpm nx run scripts:test --output-style=static` passes.

---

## Phase 13: Polish and cross-cutting concerns

- [X] T081 Raise the evidence floor from 275 to 325, and name the two new bundle-publishing jobs (`dependency-automerge`
  and `advisory-check`), in `infrastructure-as-code/forgejo/registry-retention.yaml`.
  - **Verify RED, then GREEN**: `node --test scripts/__tests__/registry-retention.test.mjs` fails, the floor being
    below runs × jobs, if the jobs are listed first. It passes after the floor is raised.
  - **Done in Phase 8**: adding the `advisory-check` failure digest made `registry-retention.test.mjs` fail with
    "keepNewest 300 is below 325 (25 durations runs × 13 bundle-publishing jobs)". The floor is now 325, and the
    comment names all 13 jobs. The yaml said 300, not 275, because `dependency-automerge` had been added in Phase 3.
- [X] T082 [P] Rewrite the affected sections of `docs/runbooks/renovate.md` (FR-043). Cover:
  - **What merges itself, and how**: the policy, the controller, the account, and the order with the lock file last.
  - **Pause and stop**: the ledger labels.
  - **The accounts and their jobs**: the `accounts` table.
  - **The record of automatic merges**: the ledger.
  - **The non-bot-work label**.
  - **The window table**: at most 5, and the groups.
  - **Weekly triage**: what to do with each new report line.
  - **The helpers**: `dependency-batch.mjs` with its exit codes.
  - **Reconcile "Never push to a bot branch"**: a person may push a fix; it is labelled, protected, and merges when
    green.
  - **C1–C12**.
  - **The base-image re-pin section**: it is now a lint failure until the entry is deleted or re-keyed.
  - **The platform paragraph's native-automerge line**.
  - **The MCM #1260 known limit**.
  - **"The token" section**: add `belay-automerge` and `DEP_AUTOMERGE_TOKEN`, with its scopes. Add the rotation steps,
    mirroring `RENOVATE_TOKEN`'s and ending with a controller dry run. Add the schedule: every **90 days**, and at once
    on suspected compromise.
  - **Line `:64`**: "the scheduled auto-merge fires" becomes the controller merging in order.
  - **Done when**: the T001 hits at `:5-7`, `:20`, `:34`, `:61-68`, `:83`, `:140` and `:279` all state the new
    procedure.
- [X] T083 [P] Update `docs/runbooks/ci.md`:
  - the security-heal section (`:224`, `:228`): the controller merges it, with one item per advisory;
  - the evidence floor (`:303`): 325 = 25 × 13;
  - the secrets table: add `DEP_AUTOMERGE_TOKEN`, with its account, scopes, the one workflow that uses it and its
    90-day rotation. Rewrite the `RENOVATE_TOKEN` row (`:327`): the heal step pushes and opens the PR, but no longer
    schedules its merge;
  - a new section, "The dependency-automerge workflow".
  - **Done when**: those lines are updated and the new section exists.
- [X] T084 [P] Update `docs/runbooks/image-scanning.md:69`: a re-pin that strands an allowlist entry now fails
  `scripts:lint` (`check-allowlist-pins.mjs`) until the entry is deleted or re-keyed.
  - **Done when**: the line describes the gate.
- [X] T085 [P] Update `docs/porting/repo-foundation-setup.md:693-700` and `:752`: the tracks, the window and the
  bot-branch push rule, matching the renovate runbook.
  - **Done when**: no line there states the old tracks or "at most 4, lock files first".
- [X] T086 [P] Update two canonical OpenWiki pages (no `resource`):
  - `openwiki/invariants/secrets-management.md`:
    - add a `DEP_AUTOMERGE_TOKEN` row naming `belay-automerge` and its 90-day rotation;
    - rewrite the `RENOVATE_TOKEN` row (`:25`), dropping "schedule its auto-merge";
    - add a short **Rotation** section stating the constitution's rule (rotate on a defined schedule, and at once on
      suspected compromise) and the schedule each token follows. Only `DEP_AUTOMERGE_TOKEN` gets a stated schedule in
      this feature.
  - `openwiki/invariants/unenforced-rules.md`: add a register row. The constitution requires every secret to rotate on
    a defined schedule. BELAY states a schedule only for `DEP_AUTOMERGE_TOKEN`, and nothing enforces any schedule.
    Name what would close it: a recorded rotation date per token, checked by the weekly report.
  - Run `node scripts/check-openwiki-okf.mjs` and `node scripts/check-openwiki-governance.mjs`.
  - **Done when**: both gates pass, and both pages carry the new rows (`/speckit-analyze` finding D1).
- [X] T087 Refresh the OpenWiki summaries of the changed docs in this PR (the `wiki-refresh` skill). Run
  `node scripts/wiki-refresh.mjs --stale`, then `--diff` and `--record <page>`. The pages are:
  - `openwiki/runbooks/renovate.md`, `ci.md` and `image-scanning.md`, plus `openwiki/runbooks/index.md`;
  - `openwiki/decisions/adr-0004-…` and `adr-0007-…`;
  - a new `openwiki/decisions/adr-0009-…`, with `openwiki/decisions/index.md`.
  - **Done when**: `node scripts/wiki-refresh.mjs --stale` lists nothing, and `node scripts/check-openwiki-okf.mjs`
    passes.
- [X] T088 Add the ADR-0009 line to `AGENTS.md`'s Decisions index, and append "superseded in part by ADR-0009" to the
  ADR-0007 line (`AGENTS.md:65`).
  - **Done when**: both lines are present, and `node scripts/check-openwiki-governance.mjs` passes.
  - **Done (2026-12-14)**: both lines were already present from the Phase 3 pull-forward; governance passes. The
    ADR-0007 page description and its `openwiki/decisions/index.md` entry now also say "superseded in part by ADR-0009".
- [X] T089 Check `docs/runbooks/backlog.md` for a label taxonomy list. If it lists labels, add the three `automerge/*`
  labels. If not, record "no change: the runbook lists no full taxonomy" here.
  - **Done when**: one of the two is done.
  - **Done (2026-12-14)**: the runbook lists the taxonomy. "fourteen" (already stale) became "twenty-one", matching
    `TAXONOMY`, and an `automerge` row names the three labels. `openwiki/runbooks/backlog.md` re-recorded.
- [X] T090 **Close-out re-search**: re-run T001's command for the old identifiers. Every remaining hit in a doc that
  states current procedure is fixed, or justified here: `automerge`, `platformAutomerge`, `push to a bot branch`,
  `lock files first`, `275`, `main carries an advisory it cannot fix`, `Forgejo's auto-merge`, `C1–C11`,
  `schedule its auto-merge`, `scheduled auto-merge`.
  - **Done when**: each hit is listed with its disposition.
  - **Done (2026-12-14)**. No hits for `platformAutomerge`, `push to a bot branch`, `lock files first`,
    `main carries an advisory it cannot fix`, `C1–C11`, `schedule its auto-merge` or `scheduled auto-merge`.
    - `automerge`: every hit in `AGENTS.md`, `docs/runbooks/{renovate,ci,backlog}.md`,
      `docs/porting/repo-foundation-setup.md`, `openwiki/runbooks/*` and `openwiki/invariants/secrets-management.md`
      names the new controller, its account, its secret, its labels or rule C1's "no automerge" — current procedure,
      kept. `openwiki/decisions/adr-0004-…:16` and `adr-0007-…:35-43` are historical records of those decisions, each
      under a "Superseded in part" note — kept (an ADR is superseded, never rewritten). `adr-0009-…` describes the new
      decision — kept.
    - `275`: only `openwiki/decisions/adr-0007-…:44`, the floor as that decision raised it — historical, kept.
    - `Forgejo's auto-merge`: `adr-0007-…:4` and `openwiki/decisions/index.md:9` (the ADR-0007 description, now ending
      "Superseded in part by ADR-0009") and `adr-0009-…:14` (its context: what it replaced) — historical, kept.
- [X] T091 Run every check CI runs, from the worktree:
  - `pnpm nx run scripts:lint --output-style=static`
  - `pnpm nx run scripts:test --output-style=static`
  - `pnpm nx run pdlc:lint --output-style=static`
  - `pnpm nx run pdlc:test --output-style=static`
  - `pnpm nx run pdlc:integration --output-style=static`
  - `node scripts/check-topology-scrub.mjs`
  - `node scripts/check-openwiki-okf.mjs`

  Then confirm the changed-lines coverage gate locally where possible: `node scripts/coverage-gate.mjs` as the
  guardrails step runs it.

  Then prove that no PR runs fewer checks (FR-018):
  - `git diff origin/main -- .forgejo/workflows/guardrails.yml` prints nothing;
  - `node --test scripts/__tests__/guardrails-workflow.test.mjs` passes with its test file unchanged
    (`git diff origin/main -- scripts/__tests__/guardrails-workflow.test.mjs` prints nothing).
  - **Done when**: all exit 0 with a SKIP count of 0. Record the test count and the coverage figures here.
  - **Done (2026-12-14)**, all exit 0:
    - `scripts:lint` passes. Its two "SAST gate FAILED" lines are the gate's own selftest fixtures (a synthetic
      finding, one entry "added by selftest", expired 2000-01-01).
    - `scripts:test`: 2227 tests, 2227 pass, 0 fail, **0 skipped**, 0 todo.
    - `pdlc:lint` passes. `pdlc:test`: 488/488, 0 skipped. `pdlc:integration`: 26/26, 0 skipped.
    - `check-topology-scrub` and `check-openwiki-okf` (36 concepts) pass. `wiki-refresh --stale` lists nothing.
    - `scripts:sast` (also run, since the diff adds scripts): 0 blocking findings, 10 non-blocking warnings.
    - `coverage-gate --base origin/main`: scripts 91.20% of executable lines, pdlc 98.98%; changed lines 2082 of
      2151 covered (96.8%, floor 80%). `check-coverage`: 76 modules at or above 70%, total 93.93% of lines.
    - The gate reported "raise due at close-out, totalFloor 89 -> 91". `scripts/coverage-policy.yaml` totalFloor
      is now 91 (a tightening, so no `decisions` entry is needed). The gate re-passes.
    - FR-018: `git diff origin/main` of `guardrails.yml` and of `guardrails-workflow.test.mjs` prints nothing. That
      test passes 18/18, with 0 skipped.
- [X] T092 **Owner gate (FR-044): stop and ask the maintainer.** Ask them to complete quickstart §0 steps 1–6:
  - the account;
  - the secret;
  - the ledger issue;
  - the `CI_DIGEST_TOKEN` owner;
  - `setup-labels`.

  Also ask the owner to confirm that `belay-renovate` still has its present restrictions (FR-014): restricted, Write
  on this repository only, and on no push allowlist. Record the answer here.

  Then put `ledgerItem`, `dashboardItem` and `accounts.ciDigest` in the policy, in this PR, and loosen the T019 guard
  to "no placeholder problems".
  - **Done (2026-12-14)**. The owner's answers:
    - Steps 1 and 2: the owner created `belay-automerge` and stored `DEP_AUTOMERGE_TOKEN`.
    - FR-014: the owner confirmed `belay-renovate` is still restricted, has Write on this repository only, and is on
      no push allowlist.
    - The owner delegated steps 3 to 5 to the session.

    What the session did:
    - **Labels**: `setup-labels` created `automerge/paused`, `automerge/stopped` and `automerge/non-bot-work`. A
      re-run's dry run reports nothing to create.
    - **Ledger**: item #148, "Dependency automerge ledger", labelled `status/bot-managed`, with a body explaining the
      labels and the trust rule.
    - **Dashboard**: item #64, authored by `belay-renovate`, as `renovate-health` requires.
    - **Digest account**: `jumbleknot`, the author of every health report on #67 and of every CI failure digest on
      the last 30 PRs. The runbook's MCM #1260 known limit applies: that is the owner's own account.
    - **Policy**: `ledgerItem` 148, `dashboardItem` 64, `accounts.ciDigest` jumbleknot.
    - **Guard**: updated at the cause (FR-041). It asserts no schema or policy problems, and that the items and the
      digest login are real. RED first: 3 failures, each naming one placeholder. GREEN after the fill: 10/10.

    Checks after the fill:
    - `scripts:lint` passes. `scripts:test`: 2228/2228, 0 skipped.
    - A local read-only controller dry run against the live forge, with the session's read token mapped in the
      environment, exits 0: "ledger #148: 0 record(s) … state: running … no open bot PR".
    - A local `renovate-health --dry-run` exits 0 with the new four-line tail.
    - Not yet done: quickstart step 3. Proving that `belay-automerge`'s own token reads the required checks needs the
      workflow dispatched from the forge, after push or merge, so it moves to T093.
  - **Done when**: `policyProblems()` returns `[]` on the real file, and the guard passes.
- [ ] T093 Run quickstart §2: dispatch the controller as a dry run on `main` after merge, with
  `node scripts/forge-pr.mjs dispatch dependency-automerge.yml --ref main`.
  - **Cutover**: cancel every scheduled native auto-merge on open bot PRs and on `security-heal/sca`
    (`DELETE /pulls/{n}/merge`, with the operator's go-ahead), and close the old umbrella `security-heal` issue.
    Do this **in the same session as the merge, before the controller's next 30-minute pass**: until then, a PR with an
    already-scheduled native merge can merge without the stop rule.
  - **Unmatched PRs**: the dry run's `unmatched:` lines must be empty, or must be explained (for example, the
    `security` branch pattern). A wrong pattern is fixed in the policy before the first live window.
  - **Runner cost**: record the `advisory-check` job's duration from the first live bot run, and the resulting daily
    runner time: four bot runs, plus dispatches, plus 48 controller passes. Update research R17 with the figure.
  - **Story checks**: run quickstart §3.
  - **Done when**: the dry run lists verdicts, no PR still carries a scheduled native merge, and each §3 row's result
    is recorded here.
  - **Progress (2026-12-14), not done**:
    - **Dry run**: dispatched on `main` right after the merge as run 9969 (`workflow_dispatch`), which ended with
      success. The first scheduled pass, run 9970, also ended with success. Ledger #148 has no comments and no state
      label.
    - **Run logs**: not readable with an API token on this forge. The job API and the web log route both return 404.
    - **Cutover**: nothing to do. There was no open PR at the merge, so no native merge was scheduled, and no
      `security-heal` umbrella issue was open.
    - **Unmatched**: none, since there was no bot PR to match.
  - **Progress (2026-12-21)**:
    - **Runner cost**: the `advisory-check` steps take about 6 s together (10 runs, p50, `ci-status.mjs durations`).
    - **`/branch_protections`**: read since the fix in `fix/automerge-window`. The controller merged #152 to #157 on
      2026-12-18, each with `merged` and `main-run outcome=passed` records on ledger #148.
    - **Still open**: the dry run listed no verdicts, so `belay-automerge`'s read of `/branch_protections`, the
      runner-cost figure for R17 and the quickstart §3 rows wait for the first bot PR. A failed protections read fails
      closed, with a `skipped` record on #148.
  - **Found on the way**: Renovate's hidden-Unicode repository warning on dashboard #64, filed as item #150.
  - **Quickstart §3, run 2026-12-23/24**:

    | Row | Result |
    | --- | --- |
    | 2 pause | **Not run.** No eligible bot PR was open. `automerge/paused` was on #148 from 23:57Z to 23:59Z and changed nothing. Asking the bot for the lock-file PR outside the window needs an `unschedule-branch` tick: `dependency-batch` writes with the operator's git credential, which cannot read issues, and the tick helper is limited to rebase boxes. Run it in the 2026-12-30 window. |
    | 3 forged PR | #178, opened by the owner on `renovate/uv` with #169's body and footer, a one-line comment as its change. Green at 00:02Z. Controller dry run: `#178 renovate/uv: ineligible — author: opened by jumbleknot, not belay-renovate (policy entry uv)`. Not merged by the 00:02Z pass; the 00:30Z pass is recorded below. |
    | 3 accounts | `accounts.automerge` = `belay-renovate` in the worktree: `scripts:lint` **passes**, and `scripts:test` fails (`US3-AC5: the account inequalities hold`, "FR-013: the proposer never merges its own work"). CI runs both, so the protection holds. The quickstart row named the wrong target; corrected (T126). |
    | 7 person's push | **Not run**, for the same reason as row 2. |
    | 8 forged trailer | A `main-run outcome=failed` record for `30077d7`, posted on #148 by the owner at 00:00Z (comment 13757). The 00:02Z pass left the controller `running`, with no `stopped` label. Controller dry run: `1 ignored, not posted by belay-automerge`. Report dry run: `Ignored for who posted them this week: 1 —` that comment. |
    | 9 closed PR | `merge-when-green 140` (closed, not merged): exit 1, `outcome=nothing-merged reason=PR #140 is closed`, with and without `--any-author`. Row 9's earlier run on #161 hit a merged PR (`already-merged`, exit 0). |
    | 9 timeout | `wait-for-main --sha fdd5b19… --timeout 5` on #178's head while its checks were pending: exit 3, `outcome=timeout`. That commit had no push run at all, so the timeout was certain. A stronger run uses a `main` commit right after a merge. |
- [ ] T094 **Live routine window (FR-045, Done when)**: on the first Wednesday after delivery, run quickstart §4.
  Record:
  - the routine PR count;
  - the merge order;
  - the `merged` and `main-run` records;
  - `merged_by` = `belay-automerge`;
  - zero hand merges, zero dashboard ticks and zero hand-started bot runs;
  - the 08:30 report.
  - **Done when**: SC-001 to SC-018 are checked in the completion checklist, with evidence links.
  - **First window, 2026-12-16 — not done; it merged nothing.** Renovate opened its 5 routine PRs on time, and
    `security-heal` opened #152. Three defects stopped the window, fixed in branch `fix/automerge-window`:
    1. Every controller pass exited 1 on `GET /branch_protections` → 403. That endpoint is admin-only, and the merging
       account is a restricted Write collaborator (R6 amended: read with `CI_DIGEST_TOKEN`).
    2. The heal committed as `@noreply.invalid`, so its commit had no login. The controller labelled #152
       non-bot work, and the heal then left its own PR alone. It now commits with the email from `GET /user`.
    3. The pin group (#153) was ineligible: its `asset:` lines were not pin lines, and `\b` missed the version
       in `trivy_0.76.2_`.
    #152 was also red: a guard pinned the real file's keyed-override count at 2, and the heal adds one by design.
    The guard now derives the count from the file. Re-run this task on the next window.
  - **Second window, 2026-12-23 — not done; one PR is blocked.**
    - **Before the window**: `dependency-advisories` passed on `main` at 05:01Z.
    - **Created** (6 routine PRs, over the cap of 5): #167 pin group, #168 node, #169 uv, #170 patch and minor and
      #171 Renovate 44.264.1 between 05:02Z and 05:07Z, then #172 lock file at 06:08Z. `prHourlyLimit` equals the cap,
      but the schedule spans 05:00 to 06:59, so a window can create up to twice the cap. That fails SC-005.
    - **Merged by `belay-automerge`, in policy order**: #168 at 05:31Z, #169 at 06:31Z, #170 at 07:31Z and #172 (the
      lock file, last) at 08:31Z, plus the security heal #166 at 01:01Z. Each has a `merged` and a
      `main-run outcome=passed combined=success` record on #148. `main` (64e6ff7) is green.
    - **Bot runs**: 05:00Z scheduled, then controller dispatches at about 06:02Z, 07:01Z and 08:02Z, and the 07:17Z
      scheduled run. None was started by a person.
    - **#171** (Renovate 44.264.1) is green but stays open: `renovate/renovate-44.x` is in no policy entry.
    - **#167 is blocked** (T102): rustup `1.29.4` is a git tag from 2026-12-15 with no published `rustup-init.sha256`.
      The checksum refresh refused it (`renovate/artifacts` failed), and so did the required `guardrails / sast`
      (`sast-pin-checksums`). The `github-tags` datasource proposes tags that rustup has not released.
    - **Report, 08:31Z**: has the digest-age line and names #167 as blocked. It says `routine 2/5` because it counts
      routine PRs still open, not PRs created. It posted 10 s before #172 merged, so that merge is not listed.
    - **#171 stays open by design**: Renovate's own pin is in `scripts/check-renovate-config.mjs`, which is in
      `neverAutomerge` (research R1, "the bot's self-upgrade keeps a human merge").
    - **Follow-ups filed**: item #173 (rustup's datasource sees unpublished tags), #174 (the SC-005 cap over a 2-hour
      schedule), #175 (the report's routine count) and #176 (the report raced the last merge). The close-out PR holds
      rustup below 1.29.4 (`renovate.json`, item #173), so the pin group can rebuild without it. That hold is a
      person's change to the repository, which SC-001 must count.
    - **13:43Z check**: the hold merged by hand as #177 (`9678f81`, 12:34Z). The 13:17Z scheduled run rebuilt the pin
      group without rustup (`cd8243d`: the stamp and digest, semgrep 1.190.0 and the allowlist deletion), and
      `belay-automerge` merged #167 at 13:31Z (`30077d7`, ledger `merged` record). Its `main-run` record is not
      written yet. `main` at `30077d7` has combined state `success`, with `image-scan / sweep` passed. #171 was
      rebased at 13:17Z, then fell behind again when #167 merged. The window is drained except #171, which waits for a
      person by design. People acted twice: they merged the hold PR #177, and they asked for #171 to be merged by hand.
      SC-001 therefore does not hold for this window.
    - **14:52Z check**: #167's `main-run` record is on #148 (`merge=30077d7 outcome=passed combined=success`), so all
      five automatic merges in this window carry both records. #171 (head `ebe7531`) is green but still behind `main`, so
      it was not merged. No bot run has started since 13:17Z: the controller dispatches one only after it ticks a
      rebase for an eligible PR (`scripts/lib/automerge-recovery.mjs`, `ticks > 0`), and #171 is not eligible. The
      19:17Z scheduled run rebases it.
    - **19:47Z**: the 19:17Z run rebased #171 to `6d07daa`, and its diff was unchanged (Renovate 44.264.1 in
      `scripts/check-renovate-config.mjs`). It was up to date, every required check had passed and its combined state
      was `success`. A person merged it as asked (`d0534ba`), because `check-renovate-config.mjs` is in
      `neverAutomerge`. `main` at `d0534ba` passed, combined state `success`. The window is fully drained.
- [X] T095 Note for the Product Owner, in the PR description: proposal #86 and spec 015 are to be revised to cover
  only what 026 leaves (research R18).
  - **Done when**: the note is in the PR body.
  - **Done (2026-12-14)**: the PR body carries the note.
- [X] T096 **Record the test count** (feature 016, FR-040), after the last code commit and immediately before opening
  the PR: `node scripts/backlog.mjs record-tests --spec specs/026-dependency-update-parity --point close-out`. Record
  the count, the delta since the merge base, and the exit code here.
  - **Done (2026-12-14)**: 2597 test declarations at 2cba9af; 2211 at the merge base 34866ff (+386); posted on
    proposal #147; exit 0.
- [X] T097 **Open the PR** from a real branch (`docs/runbooks/ci.md`):
  1. `git push origin HEAD:026-dependency-update-parity`
  2. `node scripts/forge-pr.mjs open --head 026-dependency-update-parity --title "feat(026): dependency update parity" --body-file <file>`
  3. `node scripts/ci-status.mjs watch --pr <n>`, until it exits 0. Exit 3 is "still waiting", not a failure.
  4. `node scripts/forge-pr.mjs merge <n> --expect-head <full sha>`
  - **Done (2026-12-14)**:
    - The title needed the proposal marker: "feat(026): dependency update parity [Full Feature]".
    - PR #149's first two heads failed CI, and all three failures were fixed on the branch:
      - a background security review found the pin-only bypass;
      - two dependency-batch tests read the machine's git credential, which CI does not have;
      - Renovate's strict validator refused `"*"` mixed with negations.
    - It merged at 7a3b7b1, with `guardrails` and `sast` passing, as 0634729. Proposal #147 closed as merged.

## Amendment, 2026-12-18: a base-image re-pin heals without a person

The first window showed that a re-pin of `node:26-bookworm` (upstream rebuilt it with a `linux-libc-dev` fix) would sit
red on `check-allowlist-pins` until a person deleted the stale allowlist entry (research R9, amended). The owner chose to
close that gap and keep the 3-day cooling-off.

- [X] T098 [P] Tests first: `scripts/__tests__/discharge-allowlist.test.mjs` (new). It covers: a stranded entry is
  deleted and the rest kept as written; the result passes `check-allowlist-pins`; the reader agrees with the
  yaml-based loader on the real file; an unreadable list is refused unchanged; the scanned files equal image-scan's;
  Node built-ins only.
  - **Verify RED**: `ERR_MODULE_NOT_FOUND` for `scripts/lib/allowlist-discharge.mjs`.
- [X] T099 Create `scripts/lib/allowlist-discharge.mjs` and `scripts/discharge-allowlist.mjs`, and export image-scan's
  file patterns. **Verify GREEN**: 10/10. On the real tree it removes nothing.
- [X] T100 Rule C8 allows, and requires, the discharge as a post-upgrade task on every Docker update. Wire it in
  `renovate.json` and in `RENOVATE_ALLOWED_COMMANDS`. **RED**: 6 C8 tests. **GREEN**: 144/144 across
  `check-renovate-config` and `renovate-workflow.guard`.
- [X] T101 Policy `extraRequiredContexts`: schema, `requiredGlobsFor`, and `policyProblems` refuses a policy whose
  allowlist may change without the image-scan sweep. The controller judges and merges each PR against its own set,
  and the real policy carries the rule.
  - **RED**: missing export; the controller suites fail (the schema refuses the key); the real-policy guard fails.
  - **GREEN**: automerge-policy 81/81, dependency-automerge 86/86, policy guard 10/10.
- [X] T102 **Live: the re-pin heals itself.** When Renovate proposes the `node:26-bookworm` re-pin (cooling-off ends
  about 2026-12-20 18:21Z), nobody touches it. Record:
  - the PR carries the deletion of the CVE-2026-139281 entry;
  - `scripts:lint` passes;
  - `image-scan / sweep` passes on its head;
  - `belay-automerge` merges it;
  - `image-scan` on main is green again.
  If the sweep fails (the new image still carries CVE-2026-145924), record that it was left for a person, as designed.
  - **2026-12-23, not done**: Renovate proposed the re-pin from the digest record in #167
    (`20261209172426` → `20261219173941`, digest `46b147…`). The PR deletes the CVE-2026-139281 entry, and
    `image-scan / sweep` passed on its head. It has not merged: rustup `1.29.4`, in the same group, has no published
    checksum (T094).
  - **Done (2026-12-23 13:31Z)**: after the rustup hold (#177, item #173), the bot rebuilt #167 at 13:17Z. Its final head
    `cd8243d` passed `guardrails`, `sast` and `image-scan / sweep`, and still carries the CVE-2026-139281 deletion.
    `belay-automerge` merged it at 13:31Z as `30077d7`, and `image-scan / sweep` on `main` passed. The re-pin itself
    needed no person. Unblocking its group did (#177).

## Amendment, 2026-12-18: a main-run record says whether main is green

After #154 and #157 merged, the ledger recorded "The run on main … passed" while the dev container build and the
image sweep were red on the same commits. `passed` judges the required checks only, which is right for the stop rule,
but a reader took it for "main is green" (the forge's mark is every context). The owner asked for the record to say both.
An optional failure is reported, never acted on: merging continues.

- [X] T103 [P] Tests first: `checkSha` returns the judged event's optional contexts as `advisory` (failed) and
  `advisoryWaiting`; a `main-run` record carries `combined` (`success`, `failure` or `pending`; anything else is
  refused; absent on older records); the controller's sentence states both results and names the optional checks;
  the weekly report says "main is not green" beside a passed main run.
  - **Verify RED**: `checkSha` → `TypeError` reading `advisory`; the ledger and controller suites → `combined`
    undefined (6 tests); the report → "all main runs passed" for a week whose main was red.
- [X] T104 `checkSha` returns both lists; ledger field `combined`; `combinedOf` in the controller's `settleMainRun`;
  `mainRunOf` and the "not green" notes in `renovate-health.mjs`. Contracts `automerge-ledger.md` and
  `weekly-report.md` and the renovate runbook updated. **Verify GREEN**: 384/384 across ci-status, automerge-ledger,
  dependency-automerge, dependency-batch and renovate-health.

## Amendment, 2026-12-20: the re-pin PR must pass C6

A rehearsal of Wednesday's re-pin on the real tree: put the new `node:26-bookworm` digest (`46b1474e…`) in the `FROM`
line, run the discharge, then the gates. `check-allowlist-pins` passed, the controller's `eligibility` admitted the diff
under `pin-group` with `image-scan / sweep` required, and the sweep passed (0 blocking). **But C6 failed**: the
`unmanaged-pins.yaml` exclusion for the allowlist's `image:` lines matched nothing once the list was empty, so
`scripts:lint`, and so the required `guardrails`, would have failed the very PR the discharge exists to let merge.

- [X] T105 [P] Tests first, in `check-renovate-config.test.mjs`: an image key in `security/images/allowlist.yaml` is not
  a pin and needs no exclusion; C6 passes with the list emptied; the real exclusions list has no entry for the file.
  - **Verify RED**: 2 of the 3 fail (the key is detected as a pin; the real list still has the exclusion).
- [X] T106 C6 skips `security/images/allowlist.yaml` (`SKIP_PATH`), and the exclusion is deleted. **Verify GREEN**:
  128/128. The rehearsal above, repeated on this branch: discharge, `check-allowlist-pins`, `check-renovate-config` and
  the OKF gate all pass.

## Amendment, 2026-12-20: User Story 11, matured base-image digests (R19)

One pull request carries the plan, the tasks and the code. It merges before the 2026-12-23 window (decided 2026-12-21), so
the digest already waiting is recorded before upstream can replace it, and that window proves T102 through this path.

- [X] T107 [US11] Contract [contracts/digest-record.md](contracts/digest-record.md): where the record lives, its fields,
  the stamp, the run's exits and the `ref` it hands on.
- [X] T108 [P] [US11] Tests first, `digest-pins.test.mjs` and `digest-recorder.test.mjs`: FR-047 to FR-050, FR-052 and
  FR-053, both registries, the forge client, the command line, and the token never in argv or a message.
  - **Verify RED**: both `ERR_MODULE_NOT_FOUND`.
- [X] T109 [US11] `scripts/lib/digest-pins.mjs` and `scripts/digest-recorder.mjs`, ported from MCM. **Verify GREEN**: 7/7
  and 28/28. A live dry run read `46b1474ea201…` with stamp `20261219173941`.
- [X] T110 [P] [US11] Tests first, `automerge-policy.test.mjs`: a re-pin that moves the stamp and the digest is admitted
  by the pin group; a stamp line carrying anything else is not. Found by analysis: comments are never pins, so the
  controller would have refused every re-pin.
  - **Verify RED**: the first is refused as `pin-only`.
- [X] T111 [US11] The `matured-stamp` detector and its mask. **Verify GREEN**: 83/83.
- [X] T112 [P] [US11] Tests first, rule C13 (FR-054) in `check-renovate-config.test.mjs`, and the recorder step and the
  record's environment in `renovate-workflow.guard.test.mjs`.
  - **Verify RED**: 19 and 3 fail; C13 is not a rule, and there is no recorder step.
- [X] T113 [US11] Rule C13 with its self-test breaks; `renovate.json`; `renovate.yml`; the stamp in
  `.devcontainer/toolchain.Dockerfile`. **Verify GREEN**: 147/147 and 22/22; the strict validator accepts the config.
- [X] T114 [P] [US11] Tests first, `renovate-health.test.mjs`: each base image's pin, newest and matured ages; failed and
  missed runs; an unreadable record (scenario 6, FR-053). **Verify RED**: 3 fail, no such lines.
- [X] T115 [US11] The report lines. **Verify GREEN**: 57/57, a healthy week still four lines.
- [X] T116 [US11] Dry run (FR-055): the pinned Renovate, with the real `renovate.json`, Dockerfile and workflow
  environment, against records `updateRecord` built. All on `renovate/pin-group`:

  | Scenario | Digests recorded | Result |
  | --- | --- | --- |
  | 1 | 3.2 d and 1.2 d | proposes the 3.2 d one |
  | 2 | 5.2 d and 3.2 d | proposes the 3.2 d one |
  | 3 | 2.9 d | pending, no branch |
  | 4 | older than the pin | no update |
- [X] T117 [US11] Docs: the renovate runbook and its wiki page, and the config, workflow and report contracts.
- [X] T118 [US11] Merge before the window, not after it. The stamp stays `20261209172426`, because the pin has not moved.
  `image-scan / sweep` (not required) fails on the PR for CVE-2026-143290 in the current pin. The waiting digest
  `46b147…` has no fixable Critical (scanned 2026-12-21), so T102's re-pin clears it.
- [X] T119 [US11] **Owner**: protect `renovate-digest-record` once the first run has created it (runbook, "The base-image
  digest record").
  - **Done (2026-12-22)**: the rule was set at 00:48Z, with push allowed only for `belay-renovate` (no teams, no deploy
    keys); other tokens read `user_can_push: false`. The bot still writes: its 01:17 run committed `011caa3`, with no
    errors. `apply_to_admins` is off, so admins can still push; that is the owner's call. Force push and deletion have no field in this forge's
    API, and were not tested, because a test would risk the record.
- [X] T120 [US11] **Live**: the first bot run on `main` creates the branch and records the current digest with its push
  time, and `renovate/verdict` passes. Record both here and post the outcome on MCM item #1313.
  - **Done (2026-12-21, the scheduled 13:17Z run on 031bde7)**: `belay-renovate` created the branch (`e867258`) with the
    pinned digest and `46b147…` at `2026-12-19T17:39:41Z`, no errors. `renovate/verdict` passed. The dashboard lists
    `20261209172426` → `20261219173941`, so Renovate read the record.

---

## Amendment, 2026-12-24: fixes from the 2026-12-23 window (R20, items #173 to #176)

This amendment, its code and the T093/T094 evidence go in the one close-out PR. It must merge before the 2026-12-30
window, which is the live check.

- [X] T121 Spec FR-056 to FR-059 and SC-021/SC-022, research R20, the plan row, the data model's weekly batch, and the
  C4, C8 and weekly-report contracts.
- [X] T122 [P] Tests first, `check-renovate-config.test.mjs`:
  - C4 fails on a routine schedule that spans two clock hours, at the top level or in `lockFileMaintenance`
    (FR-056);
  - C8 fails on a checksum-paired tool whose datasource is `github-tags` or `crate`, naming the tool;
  - C8 accepts `github-releases` and `custom.rustup-dist` (FR-057).
  - **Verify RED**: the two-hour schedule and the tag source pass C4 and C8.
  - **Verify RED (2026-12-24)**: 4 fail; the two-hour schedule and the tag and crate sources pass C4 and C8.
- [X] T123 Rules C4 and C8, each with a self-test break.
  - `renovate.json`: the window becomes `* 5 * * 3` (top level and `lockFileMaintenance`); a `rustup-dist` custom
    datasource reads rustup's versions; cargo-audit's versions come from `github-releases` on `rustsec/rustsec`; the
    rustup 1.29.4 hold is removed.
  - Guards and fixtures that assert the two-hour window are updated to the new premise, never deleted.
  - **Verify GREEN**, plus the strict validator.
  - **Verify GREEN**: 153/153, the self-test carries `C4:one-hour-window` and `C8:unreleased-source`, 72 pins
    managed, 4 holds justified, the strict validator accepts the config (44.264.1, run locally with `--ignore-scripts`, so without RE2; CI validates with RE2). A local Renovate lookup
    against a copy of `release-stable.toml` proposes 1.29.4 when the file names it, and nothing when it names 1.29.3.
- [X] T124 [P] Tests first, `renovate-health.test.mjs`:
  - the routine count includes a PR the window opened that has since merged;
  - it excludes a PR on a routine branch whose author is not the bot;
  - a count over the cap is a finding;
  - a `still draining` line names an open, unblocked PR the window opened;
  - the lock file is not `starved` while its PR is draining (FR-058, FR-059).
  - **Verify RED**: the count is the open PRs, and there is no draining line.
  - **Verify RED (2026-12-24)**: 4 fail; `routine 0/5` and no draining line. Two more found against the live forge,
    each RED first: a merged PR whose branch was deleted reports `head.ref` `refs/pull/<n>/head` (only `head.label`
    keeps the name), and Renovate's own update #171 spent a window slot without being counted.
- [X] T125 The report changes. **Verify GREEN**; a healthy week still has the same lines.
  - **Verify GREEN**: 63/63. A dry run against the live forge reads the 2026-12-23 window as `routine 6/5 · exceeded:
    1 more than the cap; opened: #167, #168, #169, #170, #171, #172`; the posted report had said `routine 2/5`.
- [X] T126 Docs:
  - `docs/runbooks/renovate.md`: the window, the hold list, C4 and C8, the report rows;
  - spec 011's `renovate-config.md` C4 and C8 rows;
  - the quickstart §3 row for `accounts.automerge` = `accounts.dependencyBot`, which `scripts:test` catches, not
    `scripts:lint` (T093);
  - the openwiki refresh.
- [ ] T127 Live, the 2026-12-30 window:
  - at most 5 routine PRs, and the report counts the window's PRs (SC-021);
  - no rustup or cargo-audit update fails its checksum refresh (SC-022).
  - T093 §3 rows 2 (pause) and 7 (a person's push), on an eligible PR the window opens.
  - Then close items #173 to #176, saying how each was verified.

## Dependencies and execution order

```text
Phase 1 (T001–T004)
  └─► Phase 2 Foundational (T005–T015)
        ├─► US1 (T016–T030) ─┬─► US2 (T031–T036) ─► US3 (T037–T042) ══► MVP checkpoint
        │                    │
        │                    ├─► US4 (T043–T047)  needs US1's controller
        │                    ├─► US5 (T048–T055)  needs US1's controller; T053 also feeds US9
        │                    ├─► US7 (T066–T071)  needs US1's controller; withholding also touches US5's step 6
        │                    └─► US10 (T079–T080) needs the ledger (T009), US5 (sharedFailures) and US8 (trust)
        ├─► US6 (T056–T065)  independent of the controller, except that T063 touches security-heal after T029 and T041
        ├─► US8 (T072–T074)  needs T009 and T052
        └─► US9 (T075–T078)  needs T024 and T053
Polish (T081–T097) after all stories; T092 → T093 → T094 in order, and T094 waits for the next Wednesday window.
```

- **Hard pairing**: T028 (`renovate.json` automerge off) and T025/T026 (the controller) land in the same PR.
  Post-merge, T093's cutover runs before the next window.
- **Same-file chains, never parallel**:
  - `scripts/dependency-automerge.mjs`: T025 → T034 → T047 → T055 → T070 → T077.
  - `scripts/security-heal.mjs`: T029 → T041 → T063 → T071.
  - `scripts/check-renovate-config.mjs`: T011 → T028 → T040 → T046 → T065.
  - `scripts/renovate-health.mjs`: T074 → T080.

## Parallel opportunities

- **Phase 2**: the tests T005, T008, T010, T012 and T014 run in parallel. So do their implementations T006, T009,
  T011, T013 and T015, which touch different files.
- **US1 tests**: T016–T022 run in parallel.
- **US5**: T048–T050 run in parallel, then the libraries T052–T054.
- **US6**: the tests T056–T060 run in parallel, and so do T061, T064 and T065.
- **US6, US8 and US9 tests** can be written alongside US1 once Phase 2 is done.
- **Polish docs**: T082–T086 run in parallel.

Example: launching the US5 libraries together.

```text
Task: "Create scripts/lib/failure-cause.mjs per research R11 (T052)"
Task: "Create scripts/lib/renovate-dashboard.mjs (T053)"
Task: "Create scripts/lib/automerge-recovery.mjs per research R12 (T054)"
```

## Implementation strategy

1. **MVP (P1, Stories 1–3)**: Phases 1–5. This gives safe automatic merging under the written policy, with pause, the
   stop rule and verified identity. Validate it with the US1–US3 tests and quickstart §2–§3.
2. **P2 (Stories 4–7)**: grouping and order, recovery, `main` first, and protecting non-bot work. Each one is testable
   on its own.
3. **P3 (Stories 8–10)**: trust in reports, the helper CLI, and the weekly story.
4. **One PR is likely** (`openwiki/process/pull-request-batching.md`). Split it only if a failure would be ambiguous,
   and never separate T028 from T025/T026.
5. **Done means** the live window (T094) has cleared the same day with zero hands. A green dry run is not done.

## Completion checklist

Before marking `026-dependency-update-parity` complete, verify every success criterion in [spec.md](spec.md):

- [ ] **SC-001**: In a normal week, every eligible PR whose checks pass merges with zero Engineer actions (T094).
- [ ] **SC-002**: No major, no PR with a failed or missing required check, no policy-changing PR, and no PR by a
  non-bot author is ever merged automatically (T016, T017, T037).
- [ ] **SC-003**: Pause and resume are one action each; while paused, zero automatic merges (T031, quickstart §3).
- [ ] **SC-004**: After a failed `main` run that follows an automatic merge, zero further automatic merges until
  `main` passes (T032).
- [ ] **SC-005**: At most 5 routine PRs; the lock file merges last, with no rebase caused by it (T043, T044, T094).
- [ ] **SC-006**: Zero hand merges, zero hand-ticked dashboard entries, and zero hand-started bot runs in a normal week
  (T094).
- [ ] **SC-007**: The repo-wide check result is less than 1 hour old at each window (T057, T094).
- [ ] **SC-008**: A newly applying advisory is detected within 1 day; an unfixable one has exactly one item (T056,
  T058).
- [ ] **SC-009**: An uncapped override fails before merge (T059).
- [ ] **SC-010**: The checksum-guarded and auto-refreshed tool sets are identical (T060).
- [ ] **SC-011**: No person's commit on a bot PR is discarded, and such a PR merges when green (T067, T068).
- [ ] **SC-012**: A wrong-author record changes nothing, and appears, linked, in that week's report (T072, T073).
- [ ] **SC-013**: A helper that merges nothing, or sees a failed run, exits with failure (T075).
- [ ] **SC-014**: The report names the shared failure, the waiting count and trend, the merges and the state (T079).
- [ ] **SC-015**: Renaming an account is one setting, plus one secret where it applies (T037, T039).
- [ ] **SC-016**: No guard test was deleted. Check with
  `git diff --diff-filter=D --name-only origin/main -- scripts/__tests__/`, which must print nothing.
- [ ] **SC-017**: 100% of automatic merges have `merged` and `main-run` records (T033, T094).
- [ ] **SC-018**: No base-image re-pin merges while it strands an allowlist entry (T018, T027).
- [ ] All test tasks used the TDD checkpoint format, with Verify RED confirmed before implementation.
- [ ] `pnpm nx run scripts:lint --output-style=static` and `pnpm nx run scripts:test --output-style=static` pass, with
  changed lines at least 80%, every module at least 70%, and the floor of 89 held.
- [ ] `pdlc:lint`, `pdlc:test` and `pdlc:integration` pass (CI runs them).
- [ ] The OKF gate passes, and `wiki-refresh.mjs --stale` lists nothing.
- [ ] `rtk gain` shows more than 80% compression (run last).

Platform Parity Table: not applicable. This is repository tooling with no frontend client (per the template's
"Adapting to project type").
