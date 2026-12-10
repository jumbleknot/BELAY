# Tasks: Changed code must be tested, and coverage cannot silently decline

**Input**: [spec.md](spec.md), [plan.md](plan.md). **Tests**: REQUIRED.

## Phase 1: Setup

- [x] T001 **Doc-impact sweep**: `git grep -n -E "70%|check-coverage|coverage-policy" -- '*.md' ':!specs/' ':!docs/decisions/'`
  - `docs/runbooks/ci.md`, `openwiki/runbooks/ci.md`, `openwiki/invariants/testing-tiers.md`, `unenforced-rules.md`,
    `feature-validation-checklist.md`, `nx-task-runner.md`, `docs/porting/repo-foundation-setup.md` → T008
  - `README.md`, `mcp-servers/pdlc/README.md`, `docs/BELAY-Learnings.md`, `docs/templates/feature-test-tasks-template.md`
    → no change: they describe the 70% rule, which stands (FR-007)
- [x] T002 **Record the test baseline** (2176 declarations at `6998831`; not from a proposal, nothing posted): `node scripts/backlog.mjs record-tests --spec specs/025-changed-lines-coverage --point baseline`

## Phase 2: US1 and US2 - the check (P1)

- [x] T003 [US1] [US2] Write `scripts/__tests__/coverage-gate.test.mjs`
  - **Scenarios covered**: US1-AC1 to AC6, US2-AC1 to AC4
  - **Verify RED**: `node --test scripts/__tests__/coverage-gate.test.mjs` → fails, `Cannot find module`. Observed: `ERR_MODULE_NOT_FOUND`
- [x] T004 [US1] [US2] Implement `scripts/coverage-gate.mjs`, with `--selftest`; accept the policy keys in
  `scripts/check-coverage.mjs` (prerequisite: T003 verified RED)
  - **Verify GREEN**: the T003 command → 0 failures, 0 skipped; `check-coverage.test.mjs` still passes unchanged

## Phase 3: Wiring

- [x] T005 Extend `scripts/__tests__/guardrails-workflow.test.mjs` for the step and the full-history checkout
  - **Verify RED**: `node --test scripts/__tests__/guardrails-workflow.test.mjs` → at least 1 failing (no such step). Observed: 2 failing
- [x] T006 Add the step to `guardrails.yml`, the selftest to `scripts:lint`, coverage to `pdlc:integration`, `outputs` to
  both `test` targets, and the measured policy keys
  - **Verify GREEN**: the T005 command → 0 failures; `node scripts/check-ci-digest-coverage.mjs` exits 0
- [x] T007 Determinism: run the tiers twice on one commit and compare the verdicts (SC-003)
  - **Recorded 2026-12-10**: FAILED on Node's merged lcov (6 or 7 lines flip), so T007a was added. With it, all three
    reports are byte-identical over 3 runs: `scripts` 90.02% (Node's total reads 93.08%), `pdlc` 98.98%. Floors 89, 98
- [x] T007a Union the raw per-process coverage: `scripts/__tests__/line-coverage.test.mjs`, `scripts/lib/line-coverage.mjs`
  - **Verify RED**: `node --test scripts/__tests__/line-coverage.test.mjs` → `ERR_MODULE_NOT_FOUND`. Observed
  - **Verify GREEN**: the same command → 0 failures. Observed

## Phase 4: Polish

- [x] T008 Fix each sweep hit, refresh the wiki pages whose source changed
- [x] T008a Amend the constitution to 1.3.0 (Code Coverage Policy); refresh `openwiki/process/constitution.md`; record in
  `unenforced-rules.md` what the gate does not enforce yet
- [x] T009 **Close-out re-search** of T001's terms
- [x] T010 All five CI targets and the gate pass locally
- [x] T011 **Record the test count** (2207 at `4b0504a`, +31; nothing posted; exit 0): the T002 command with `--point close-out`
- [x] T012 **Open the PR** (`docs/runbooks/ci.md`): branch `025-changed-lines-coverage`, PR #142
