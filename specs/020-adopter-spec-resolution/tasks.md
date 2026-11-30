---

description: "Tasks: proposal intake that finds the right spec in every adopting repository"
---

# Tasks: Proposal intake that finds the right spec in every adopting repository

**Input**: Design documents from `specs/020-adopter-spec-resolution/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/merge-plan-and-setup.md

**Tests**: REQUIRED (constitution "Test-Driven Development"). TDD checkpoint format per
`docs/templates/feature-test-tasks-template.md`. Documentation and config tasks use "Done when".

Commands run from the repository root unless stated. Node's own flags go **before** the file path.

## Phase 1: Setup

- [x] T001 **Doc-impact sweep**. Terms: `specs/<branch>`, `feature.json`, `check_setup`, `closes only when`,
  `feature-merged`. Command, per term:
  `git grep -n -F "<term>" -- '*.md' ':!specs/' ':!docs/proposals/' ':!docs/decisions/'`. Record each hit and the
  task that handles it, or why none is needed.
  - `docs/runbooks/ci.md:204` (`specs/<branch>/spec.md`), `:197-213` (the workflow) → T014
  - `docs/runbooks/backlog.md:128,135` (`before_plan` writes `feature.json`; closing) → T014
  - `.claude/skills/forgejo-issues/SKILL.md:111` (closing) → T014
  - `.claude/skills/speckit-belay-feature-dir/SKILL.md:3,14,28-31` (the order) → T014
  - `docs/runbooks/spec-kit.md:73` row 7a (the order) → T014; `:72` row 7 and `:90`: no change (the stage hook reads
    `feature.json`, which the planning hook now keeps right; `:90` forbids hand edits, still true)
  - `.claude/skills/speckit-belay-spec-stage/SKILL.md`: no change (after `before_plan` has run, `feature.json` is right)
  - `docs/runbooks/pdlc.md:113,316,344-346,370` (`check_setup`, hand-off) → T012, T015
  - `mcp-servers/pdlc/skill/proposal-intake/SKILL.md:37` (`check_setup`) → T011
  - `mcp-servers/pdlc/README.md:17,26`: no change (names the tool; "only the merge closes it" stays true)
  - `openwiki/runbooks/{ci,backlog,pdlc,spec-kit}.md`: derived, refreshed in T016; `openwiki/process/spec-driven-development.md`,
    `openwiki/projects/repository.md`, `openwiki/invariants/secrets-management.md`: mention `feature.json` or
    `feature-merged` without the changed rules; no change
- [x] T002 **Record the test baseline**:
  `node scripts/backlog.mjs record-tests --spec specs/020-adopter-spec-resolution --point baseline`; record the count,
  the commit and the exit code here.
  - **Recorded**: 2001 test declarations at `1a4356f`, exit 0, posted on proposal #117

---

## Phase 2: Foundational — the branch → spec rule (blocks US1, US2)

- [x] T003 [P] Write `scripts/__tests__/spec-for-branch.test.mjs`: exact match wins over a number match; `NNN-slug-part2`
  finds `NNN-slug`; a `type/NNN-slug` branch uses its last segment; a timestamp branch matches its timestamp folder and
  not a `NNN` folder; two folders sharing a number and no exact match → ambiguous with both; no number → none;
  `main` → none (data-model.md SpecMatch).
  - **Verify RED**: `node --test scripts/__tests__/spec-for-branch.test.mjs` → expected: fails (module missing)
- [x] T004 Implement `scripts/lib/spec-for-branch.mjs` (`specForBranch(branch, folders)`, research R1).
  - **Verify GREEN**: same command → expected: all pass
  - **Result**: RED was ERR_MODULE_NOT_FOUND; GREEN 8/8

---

## Phase 3: User Story 1 — a multi-PR feature closes its proposal once, at the end (P1) 🎯 MVP

### Tests (write first, see them fail)

- [x] T005 [US1] In `scripts/__tests__/feature-merged.test.mjs` add: a branch `NNN-slug-part2` with only `specs/NNN-slug/`
  finds the spec (US1-AC1); a `[Partial Feature]` title posts one partly-merged comment with
  `<!-- pdlc-partial: sha=… -->`, changes no label and does not close, and a re-run posts nothing (US1-AC2); a
  `[Full Feature]` title closes as today (US1-AC3); no marker closes and the comment says so (US1-AC4); two candidate
  folders → nothing written and the ambiguity logged (US1-AC5); the title comes from the merge subject when the forge
  has no pull request for the commit (edge case).
  - **Verify RED**: `node --test scripts/__tests__/feature-merged.test.mjs` → expected: the new tests fail
- [x] T006 [US1] Implement in `scripts/feature-merged.mjs`: folder lookup via `specForBranch` over
  `git ls-tree --name-only <sha> specs/`; `titleMarker(title)`; the title from the forge or the merge subject; the
  partial path; the no-marker line (contracts/merge-plan-and-setup.md).
  - **Verify GREEN**: same command → expected: all pass, including every existing test unchanged
  - **Result**: RED 5 failed (AC3 passed by design: today's behaviour); GREEN 32/32 with the workflow guard. Dry run on `1a4356f` found proposal #114 (already closed: nothing to do)

---

## Phase 4: User Story 2 — planning a branch plans that branch's spec (P1)

- [x] T007 [US2] In `scripts/__tests__/feature-dir.test.mjs` add: a `feature.json` naming another existing spec is
  replaced by the branch's and the output names the old folder (US2-AC1); `NNN-slug-part2` resolves `specs/NNN-slug`
  (US2-AC2); the env var still wins (US2-AC3); on a branch with no spec, `feature.json` is used (US2-AC4). Update any
  existing test whose premise was "feature.json first" to the new order, asserting the new premise.
  - **Verify RED**: `node --test scripts/__tests__/feature-dir.test.mjs` → expected: AC1 and AC2 fail
- [x] T008 [US2] Implement the order in `scripts/feature-dir.mjs` (research R3; output lines in the contract).
  - **Verify GREEN**: same command → expected: all pass
  - **Result**: the old "feature.json first" test was rewritten to the new premise (US2-AC1); RED 4 failed; GREEN 10/10. Quickstart step 4 printed `replaced .specify/feature.json, which named specs/019-clean-spec-first-look`

---

## Phase 5: User Story 3 — `check_setup` warns (P2)

- [x] T009 [US3] In `mcp-servers/pdlc/tests/unit/helpers/fake-forge.mjs`, add a `GET /repos/{o}/{r}/branches` route
  over `state.branches` (paged like the other list routes). In `tests/unit/setup-check.test.mjs` add: a tracked
  `.specify/feature.json` warns `feature_json_tracked` (US3-AC1); `chore/1129-security-cadence` with no scope warns
  `numbered_branches_unscoped` naming it (US3-AC2); a `branch_prefix` in `.specify/extensions/git/git-config.yml`
  silences it (US3-AC3); a refused branch listing gives `branches_unchecked` (US3-AC4); `ok` is the same in each.
  Update the two exact-shape assertions to include `warnings: []` (the result's premise changed).
  - **Verify RED**: `cd mcp-servers/pdlc && node --test tests/unit/setup-check.test.mjs` → expected: new tests fail
- [x] T010 [US3] Implement the warnings in `mcp-servers/pdlc/src/setup-check.mjs` (research R4; data-model.md
  SetupWarning.code, SetupWarning.message); update `check_setup`'s description in `src/tool-contract.mjs`.
  - **Verify GREEN**: same command → expected: all pass
  - **Result**: RED 7 failed (5 new, 2 exact-shape); GREEN 17/17
- [x] T011 [US3] `mcp-servers/pdlc/skill/proposal-intake/SKILL.md`: relay `warnings` after `check_setup`, without
  stopping on them. **Done when**: the step names `warnings` and says they do not block.

---

## Phase 6: User Story 4 — the rules are written down (P3)

- [x] T012 [P] [US4] `docs/runbooks/pdlc.md` hand-off guide: the label rule, the title markers, `spec-for-branch.mjs`
  in the list of copied files, and the three traps. **Done when**: SC-004's two questions are answered there.
- [x] T013 [P] [US4] Amend `specs/014-pdlc-proposal-intake/contracts/tools.md` (`check_setup` output and label rule),
  `specs/016-pdlc-spec-intake/contracts/feature-merged.md` and `contracts/tools.md` ("amended by 020").
  **Done when**: each states the 020 behaviour.
- [x] T014 [P] [US4] `docs/runbooks/ci.md` (feature-merged section, PR loop), `docs/runbooks/backlog.md` (closing),
  `.claude/skills/forgejo-issues/SKILL.md` (closing), `docs/runbooks/spec-kit.md` row 7a and
  `.claude/skills/speckit-belay-feature-dir/SKILL.md` (the order). **Done when**: each states the 020 behaviour.

---

## Phase 7: Polish

- [x] T015 Bump `mcp-servers/pdlc/package.json`, `manifest.json`, the pane footer and `appInfo` in
  `ui/document-pane.html` to 0.2.9, and the hand-off minimum in `docs/runbooks/pdlc.md`.
  **Done when**: `pdlc:test`'s version tests pass.
- [x] T016 Refresh each `openwiki/` page `node scripts/wiki-refresh.mjs --stale` lists (`--diff`, edit, `--record`).
  **Done when**: `--stale` prints nothing.
  - **Result**: `openwiki/runbooks/{backlog,ci,pdlc,spec-kit}.md` edited and recorded; `--stale` prints nothing
- [x] T017 **Close-out re-search**: re-run T001's searches; every hit stating current procedure is right.
  - **Result**: `specs/<branch>`, `same colours`, `naming an existing spec`: no hits outside `specs/`
- [x] T018 Run `node scripts/check-speckit-overrides.mjs`, `scripts:lint`, `scripts:test`, `pdlc:lint`, `pdlc:test`,
  `pdlc:integration` with `--output-style=static`. **Done when**: all pass with 0 skipped.
  - **Result**: override gate passed; both lints passed; `scripts:test` 1683/1683, `pdlc:test` 431/431, `pdlc:integration` 21/21, 0 skipped
- [x] T019 **Record the test count**:
  `node scripts/backlog.mjs record-tests --spec specs/020-adopter-spec-resolution --point close-out`.
  - **Recorded**: 2024 test declarations at `925cff9` (+23 vs `1a4356f`), posted on proposal #117
- [x] T020 **Open the PR** from a real branch, title ending in `[Full Feature]` (`openwiki/runbooks/ci.md`).
  - **Opened**: branch `020-adopter-spec-resolution`, PR #120

## Dependencies

T003→T004→(T005→T006, T007→T008). T009→T010→T011 independent of US1/US2. US4 and Polish after the code.
