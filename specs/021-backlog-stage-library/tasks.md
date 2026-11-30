---

description: "Tasks: the proposal stage change and test-count comment as importable libraries"
---

# Tasks: The proposal stage change and test-count comment as importable libraries

**Input**: Design documents from `specs/021-backlog-stage-library/`

**Tests**: REQUIRED (constitution "Test-Driven Development"), TDD checkpoint format per
`docs/templates/feature-test-tasks-template.md`. Commands run from the repository root.

## Phase 1: Setup

- [ ] T001 **Doc-impact sweep**. Terms: `backlog.mjs stage`, `record-tests`, `stage <n>`. Command:
  `git grep -n -F "<term>" -- '*.md' ':!specs/' ':!docs/proposals/' ':!docs/decisions/'`. Record each hit and its task.
- [ ] T002 **Record the test baseline**:
  `node scripts/backlog.mjs record-tests --spec specs/021-backlog-stage-library --point baseline` (not from a proposal:
  it prints the count and posts nothing); record the count and commit here.

## Phase 2: User Story 1 — the stage change as a library (P1) 🎯 MVP

- [ ] T003 [US1] Write `scripts/__tests__/proposal-stage.test.mjs` with a fake ForgePort (data-model.md ForgePort):
  moved with comment-then-remove-then-add and today's texts (US1-AC1, both targets); already (US1-AC2); each refusal
  writes nothing (US1-AC3: pull request, not a proposal, bot-managed, closed, forbidden move, bad target, no branch);
  a port error propagates unchanged.
  - **Verify RED**: `node --test scripts/__tests__/proposal-stage.test.mjs` → expected: fails (module missing)
- [ ] T004 [US1] Implement `scripts/lib/proposal-stage.mjs` (contracts/libraries.md).
  - **Verify GREEN**: same command → expected: all pass

## Phase 3: User Story 2 — the test-count comment as a library (P2)

- [ ] T005 [US2] Write `scripts/__tests__/proposal-test-count.test.mjs`: posts today's baseline and close-out texts
  (US2-AC1); each skip reason posts nothing (US2-AC2).
  - **Verify RED**: `node --test scripts/__tests__/proposal-test-count.test.mjs` → expected: fails (module missing)
- [ ] T006 [US2] Implement `scripts/lib/proposal-test-count.mjs`.
  - **Verify GREEN**: same command → expected: all pass

## Phase 4: User Story 3 — BELAY's commands unchanged (P1)

- [ ] T007 [US3] Make `stage` and `record-tests` in `scripts/backlog.mjs` thin wrappers over the libraries (a port from
  `c.call`; `ProposalStageRefusal` → `BacklogError(EXIT.usage)`).
  - **Verify GREEN**: `node --test scripts/__tests__/backlog.test.mjs` → expected: all pass, file unchanged
    (US3-AC1, SC-001)

## Phase 5: Polish

- [ ] T008 [P] `docs/runbooks/pdlc.md` hand-off table and step 4/7: name the two libraries an adopter copies and the
  port it supplies. **Done when**: FR-004 holds.
- [ ] T009 Refresh each page `node scripts/wiki-refresh.mjs --stale` lists. **Done when**: it prints nothing.
- [ ] T010 Run `scripts:lint`, `scripts:test`, `pdlc:test` (the independence guard) with `--output-style=static`, and
  the quickstart. **Done when**: all pass with 0 skipped.
- [ ] T011 **Record the test count**: `node scripts/backlog.mjs record-tests --spec specs/021-backlog-stage-library
  --point close-out`.
- [ ] T012 **Open the PR** from a real branch (`openwiki/runbooks/ci.md`).
