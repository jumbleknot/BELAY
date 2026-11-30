---

description: "Tasks: adopter follow-ups from MCM on pdlc 0.2.10"
---

# Tasks: Adopter follow-ups from MCM on pdlc 0.2.10

**Input**: Design documents from `specs/023-adopter-followups/`

**Tests**: REQUIRED, TDD checkpoint format per `docs/templates/feature-test-tasks-template.md`. Commands run from the
repository root unless stated.

## Phase 1: Setup

- [x] T001 **Doc-impact sweep**. Terms: `no marker`, `MCM's convention`, `pdlc-partial`, `branch_prefix`,
  `moveProposalStage`, `testCountBody`. Command: `git grep -n -i -E "<terms>" -- '*.md' '*.mjs'`. Record each hit and
  its task.
  - **Result**: hits in `docs/runbooks/{pdlc,ci,backlog}.md`, `.claude/skills/forgejo-issues/SKILL.md`, `scripts/feature-merged.mjs`, the 016/020/021 contracts, and `openwiki/runbooks/{backlog,ci,pdlc}.md` → T014/T015; the test hits are T003, T007, T009
- [x] T002 **Record the test baseline**:
  `node scripts/backlog.mjs record-tests --spec specs/023-adopter-followups --point baseline`.
  - **Recorded**: 2066 test declarations at `5519379`, exit 0 (not from a proposal: nothing posted)

## Phase 2: User Story 1 — an unmarked merge leaves the proposal open (P1)

- [x] T003 [US1] In `scripts/__tests__/feature-merged.test.mjs`, rewrite "020 US1-AC4" to the new premise: no marker
  posts one partly-merged comment saying neither marker was present, no label change, no close, and a re-run posts
  nothing (US1-AC1). Add `scripts/__tests__/title-marker.test.mjs` for the moved rule.
  - **Verify RED**: `node --test scripts/__tests__/feature-merged.test.mjs scripts/__tests__/title-marker.test.mjs`
    → expected: the rewritten test fails (it closes) and the new file fails (module missing)
- [x] T004 [US1] Create `scripts/lib/title-marker.mjs`; in `scripts/feature-merged.mjs` import and re-export it, and
  treat `none` as partial with the contract's text (contracts/changes.md).
  - **Verify GREEN**: same command → expected: all pass
  - **Result**: RED was 2 failures in `feature-merged.test.mjs` (an unmarked title still closed) and ERR_MODULE_NOT_FOUND for `title-marker.mjs`; GREEN 27/27. The 020 "marker in the middle" assertion was updated to the new premise (open, not closed), not deleted

## Phase 3: User Story 2 — the marker guard (P1)

- [x] T005 [US2] In `scripts/__tests__/forge-pr.test.mjs`: a proposal's branch with an unmarked title is refused with
  no forge call (US2-AC1); marked titles open (US2-AC2); no proposal opens unmarked (US2-AC3).
  - **Verify RED**: `node --test scripts/__tests__/forge-pr.test.mjs` → expected: the refusal test fails
- [x] T006 [US2] Implement `proposalOf(head)` (default: the working tree's specs) and the refusal in `cmdOpen`.
  - **Verify GREEN**: same command → expected: all pass
  - **Result**: RED was the missing `proposalForBranch` export; GREEN 26/26, including the default reading this repository's 020 (proposal #117) and 022 (none) specs

## Phase 4: User Story 3 — a stage move can be finished (P1)

- [x] T007 [US3] In `scripts/__tests__/proposal-stage.test.mjs`: matching trailer + old label → remove/add, no comment,
  `resumed` (US3-AC1); matching trailer + no stage label → add only (US3-AC2); trailer on another branch → normal rules.
  - **Verify RED**: `node --test scripts/__tests__/proposal-stage.test.mjs` → expected: the new tests fail
- [x] T008 [US3] Implement in `scripts/lib/proposal-stage.mjs`; `scripts/backlog.mjs stage` prints the resumed status.
  - **Verify GREEN**: same command, plus `node --test scripts/__tests__/backlog.test.mjs` → expected: all pass
  - **Result**: RED 2 failed (US3-AC1, AC2); GREEN `proposal-stage`, `stage-trailer` and `backlog` 145/145. `stage-trailer.mjs` unchanged: the held stages come from `STAGE_LABELS`

## Phase 5: User Story 5 — count detail (P3)

- [x] T009 [US5] In `scripts/__tests__/proposal-test-count.test.mjs`: a detail is its own last paragraph; none leaves
  the text unchanged (US5-AC1, AC2).
  - **Verify RED**: `node --test scripts/__tests__/proposal-test-count.test.mjs` → expected: the detail test fails
- [x] T010 [US5] Implement in `scripts/lib/proposal-test-count.mjs`.
  - **Verify GREEN**: same command → expected: all pass
  - **Result**: RED 1 failed; GREEN 3/3

## Phase 6: User Story 4 — numbering declaration (P2)

- [x] T011 [US4] In `mcp-servers/pdlc/tests/unit/setup-check.test.mjs`: the declaration silences the warning (US4-AC1);
  `false` or absent does not (US4-AC2).
  - **Verify RED**: `cd mcp-servers/pdlc && node --test tests/unit/setup-check.test.mjs` → expected: AC1 fails
- [x] T012 [US4] Implement `declaresNumberingPatch` in `mcp-servers/pdlc/src/setup-check.mjs`; mention it in the
  warning's message.
  - **Verify GREEN**: same command → expected: all pass
  - **Result**: RED 2 failed, after regenerating the manifest (the 022 guard had flagged both changed libraries); GREEN 23/23

## Phase 7: Polish

- [x] T013 Regenerate `mcp-servers/pdlc/contract/library-files.json` (`--write`); bump the server to 0.2.11
  (`package.json`, `manifest.json`, pane footer and `appInfo`, the hand-off minimum).
  - **Result**: `--check` named `proposal-stage.mjs` and `proposal-test-count.mjs` stale; regenerated; 0.2.11 in all four places and the hand-off minimum
- [x] T014 [P] Docs from T001: `docs/runbooks/{pdlc,ci,backlog}.md`, `.claude/skills/forgejo-issues/SKILL.md`, the
  020 and 021 contracts (amended-by notes). **Done when**: FR-006 and SC-002 (`git grep` for the old rule finds only
  history in specs 020).
  - **Result**: all updated, plus the 016 contract; the old-rule grep finds only specs 020 (history) and an unrelated 002 note
- [x] T015 Refresh each page `node scripts/wiki-refresh.mjs --stale` lists.
  - **Result**: `openwiki/runbooks/{backlog,ci,pdlc}.md` edited and recorded; `--stale` prints nothing
- [x] T016 Run `scripts:lint`, `scripts:test`, `pdlc:lint`, `pdlc:test`, `pdlc:integration` (`--output-style=static`).
  **Done when**: all pass with 0 skipped.
  - **Result**: override gate passed; `scripts:lint`, `pdlc:lint` passed; `scripts:test` 1727/1727, `pdlc:test` 441/441, `pdlc:integration` 21/21, 0 skipped
- [x] T017 **Record the test count**: `node scripts/backlog.mjs record-tests --spec specs/023-adopter-followups
  --point close-out`.
  - **Recorded**: 2078 test declarations at `4ccd704` (+12 vs the merge base `5519379`); not from a proposal
- [x] T018 **Open the PR** from a real branch (`openwiki/runbooks/ci.md`).
  - **Opened**: branch `023-adopter-followups`, PR #125
