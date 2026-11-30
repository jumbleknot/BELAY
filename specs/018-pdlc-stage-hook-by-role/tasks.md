---

description: "Tasks: the pdlc Desktop route recognises a stage hook by its role"
---

# Tasks: The `pdlc` Desktop route recognises a stage hook by its role

**Input**: Design documents from `specs/018-pdlc-stage-hook-by-role/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/hook-classification.md

**Tests**: REQUIRED (constitution "Test-Driven Development"). TDD checkpoint format per
`docs/templates/feature-test-tasks-template.md`. Documentation tasks use "Done when".

Commands run from `mcp-servers/pdlc/` unless stated. Node's own flags go **before** the file path
(`node --test --test-name-pattern=<x> <file>`), or the pattern is ignored.

## Phase 1: Setup

- [x] T001 **Doc-impact sweep**. Terms: `spec-stage`, `spec_hook_unsupported`, `HANDLED`,
  `speckit.belay.spec-stage`, `0.2.4 or later`. Command, per term:
  `git grep --untracked -n -F "<term>" -- '*.md' ':!specs/' ':!docs/proposals/' ':!docs/decisions/'`
  - `docs/runbooks/pdlc.md:265` (`spec_hook_unsupported` row) → T010
  - `docs/runbooks/pdlc.md:300` (BELAY-file table, stage hooks) → T010
  - `docs/runbooks/pdlc.md:310` (`0.2.4 or later`) → T010
  - `docs/runbooks/pdlc.md`, hand-off item 4 (found by reading; it says "a mandatory `after_specify` hook" with no
    name) → T010
  - `.claude/skills/forgejo-issues/SKILL.md:20,101`, `docs/runbooks/backlog.md:123`, `docs/runbooks/spec-kit.md:68,71,80,159,161`,
    `openwiki/projects/repository.md:36`, `openwiki/runbooks/spec-kit.md:4,42,49-50`, `.claude/skills/speckit-belay-spec-stage/SKILL.md:2`:
    no change: they describe BELAY's own hook and skill, which this feature does not change
  - `mcp-servers/pdlc/skill/proposal-intake/SKILL.md:98`: no change: it relays the refusal's reason, whose text is unchanged
  - `HANDLED`: no hits in docs
- [x] T002 **Record the test baseline**: run, from the repository root,
  `node scripts/backlog.mjs record-tests --spec specs/018-pdlc-stage-hook-by-role --point baseline`, and record the
  count, the commit and the exit code here. The spec is not from a BELAY proposal, so nothing is posted.
  - **Recorded**: 1993 test declarations at `a90584f`, exit 0, "not from a proposal … nothing posted"

---

## Phase 2: Foundational

- [x] T003 Create the fixture `mcp-servers/pdlc/tests/fixtures/spec-kit/mcm-like/`: a copy of `belay-like/`'s
  `init-options.json`, scripts and prompts, with an `.specify/extensions.yml` whose hooks are MCM's block
  (`before_specify` → `speckit.git.feature`; `after_specify` → `extension: mcm`, `speckit.mcm.spec-stage`, mandatory,
  priority 20; `before_plan` → `speckit.mcm.feature-dir`, mandatory; `after_plan` → `speckit.mcm.spec-stage`, mandatory)
  - **Done when**: `find tests/fixtures/spec-kit/mcm-like -type f` lists the same 6 files as `belay-like/`

---

## Phase 3: User Story 1 — a target repository's own stage hook is handled (P1) 🎯 MVP

**Goal**: `check_spec_kit` is ok for an MCM-shaped repository, and `start_spec` does not refuse it.

**Independent Test**: `inspect()` on `mcm-like/` reports `speckit.mcm.spec-stage (after_specify)` as `server`, `ok: true`.

### Tests (write first, see them fail)

- [x] T004 [P] [US1] In `tests/unit/spec-kit-runner.test.mjs`, add "inspect: a target repository's own
  `speckit.<extension>.spec-stage` hook is handled by the server, and the check is ok". Run `inspect()` on `mcm-like/`,
  assert `ok: true`, and deep-equal `hooks` to exactly two entries: `speckit.git.feature` and `speckit.mcm.spec-stage`
  at `after_specify`, both `server`. `before_plan` and `after_plan` are not reported.
  - **Scenarios covered**: US1-AC1
  - **Verify RED**: `node --test --test-name-pattern="own .*spec-stage" tests/unit/spec-kit-runner.test.mjs` → expected:
    1 failing: `ok` is false, and `speckit.mcm.spec-stage` is `unsupported`
- [x] T005 [P] [US1] In `tests/unit/spec-tools.test.mjs`, add "start_spec accepts a target repository whose stage hook
  is named after its own extension". Use `specWorld({ fixture: <mcm-like> })` and a ready proposal, call `start_spec`,
  and assert it is not refused and returns the branch. `check_spec_kit` reports `speckit.mcm.spec-stage` as `server`.
  - **Scenarios covered**: US1-AC1, US1-AC2
  - **Verify RED**: `node --test --test-name-pattern="named after its own extension" tests/unit/spec-tools.test.mjs` →
    expected: 1 failing: `spec_hook_unsupported`

### Implementation

- [x] T006 [US1] In `src/spec-kit-runner.mjs`, add `STAGE_HOOK = /^speckit\.[a-z0-9][a-z0-9-]*\.spec-stage$/` beside
  `HANDLED`. In `classify()`, give a command that matches it `'server'`, after the `HANDLED` lookup and before the
  enabled and optional fallback (data-model.md "Handling, in order of precedence", rule 2). Update the comments on
  `HANDLED` so they name the rule. (Prerequisite: T004, T005 verified RED.)
  - **Verify GREEN**: the T004 and T005 commands → expected: 0 failures; then `pnpm nx run pdlc:test --output-style=static`
    passes with every existing test unchanged

---

## Phase 4: User Story 2 — every other mandatory hook still blocks the route (P1)

**Goal**: FR-003: nothing that is not a stage hook becomes handled.

**Independent Test**: the near-miss and unknown mandatory names are `unsupported`, and `start_spec` refuses them.

- [x] T007 [US2] In `tests/unit/spec-kit-runner.test.mjs`, add "inspect: only the exact stage-hook shape is handled".
  For each mandatory `after_specify` command `speckit.mcm.something-else`, `speckit.spec-stage`,
  `speckit.mcm.spec-stage-extra`, `speckit.a.b.spec-stage` and `speckit.MCM.spec-stage`, copy `mcm-like/` to a temp
  folder, rewrite its `extensions.yml` to hold that one hook, and assert the hook is `unsupported`, `ok` is false, and
  `reason` names it. Also assert that `belay-like/` still reports `speckit.belay.spec-stage` as `server`: the existing
  R3 test covers that. In `tests/unit/spec-tools.test.mjs`, add "start_spec still refuses a near-miss stage-hook name"
  with `speckit.mcm.spec-stage-extra`, refusing `spec_hook_unsupported` with no forge write.
  - **Scenarios covered**: US2-AC1, US2-AC2, US2-AC3
  - **Verify RED** (mutation, because these pass once T006 is right): temporarily loosen `STAGE_HOOK` to
    `/spec-stage/` → expected: the new tests fail, naming `speckit.spec-stage` and `speckit.mcm.spec-stage-extra`. Then
    revert.
  - **Verify GREEN**: `node --test --test-name-pattern="exact stage-hook shape|near-miss" tests/unit/spec-kit-runner.test.mjs tests/unit/spec-tools.test.mjs`
    → expected: 0 failures

---

## Phase 5: User Story 3 — the runbook states the naming rule (P2)

- [x] T008 [P] [US3] Amend `specs/016-pdlc-spec-intake/research.md` R3's table: the `speckit.belay.spec-stage` row
  becomes `speckit.<extension>.spec-stage` (BELAY's is `speckit.belay.spec-stage`), marked "amended by feature 018". Add
  the naming rule to the `check_spec_kit` row of `specs/016-pdlc-spec-intake/contracts/tools.md`.
  - **Done when**: both name the shape and link `specs/018-pdlc-stage-hook-by-role/contracts/hook-classification.md`
- [x] T009 [P] [US3] Bump `mcp-servers/pdlc/package.json` and `manifest.json` from 0.2.6 to 0.2.7, and the pane's
  footer and `appInfo` in `mcp-servers/pdlc/ui/document-pane.html` (found by the `document-pane-page` guard, which
  failed until they matched).
  - **Done when**: the `document-pane` version-agreement test passes
- [x] T010 [US3] In `docs/runbooks/pdlc.md`: in hand-off item 4, name the hooks `speckit.<the target's extension
  id>.spec-stage` and say that the Desktop route takes over only that name, and that any other mandatory specify or
  clarify hook blocks it. Make the same change to the BELAY-file table row. Extend the `spec_hook_unsupported` row
  with the naming rule. Change "Before starting" item 2 to 0.2.7 or later.
  - **Done when**: `grep -n "spec-stage" docs/runbooks/pdlc.md` shows the shape in all three places
- [x] T011 [US3] Refresh `openwiki/runbooks/pdlc.md` (its resource is `docs/runbooks/pdlc.md`) with the `wiki-refresh`
  skill: `node scripts/wiki-refresh.mjs --diff openwiki/runbooks/pdlc.md`, then update the summary if needed, then `--record`.
  - **Done when**: `node scripts/wiki-refresh.mjs --stale` reports nothing stale

---

## Phase 6: Polish

- [x] T012 **Close-out re-search**: re-run T001's searches. Every hit stating current procedure for a *target*
  repository names the shape, not BELAY's name alone.
  - **Result**: the only target-facing hits are `docs/runbooks/pdlc.md` (hand-off item 4, the BELAY-file row, the
    `spec_hook_unsupported` row, the minimum version), all now naming the shape. Every other hit describes BELAY's own
    hook (no change, as T001). `openwiki/runbooks/pdlc.md` gained one gotcha line and its fingerprint.
- [x] T013 Run CI's targets, from the repository root: `pnpm nx run scripts:lint`, `scripts:test`, `pdlc:lint`,
  `pdlc:test`, `pdlc:integration` (all `--output-style=static`). Read the skip count, not only the exit code.
  - **Result**: `scripts:lint` ok; `scripts:test` 1665/1665, 0 skipped; `pdlc:lint` ok; `pdlc:test` 422/422, 0
    skipped (418 before plus 4 new); `pdlc:integration` 21/21, 0 skipped. `node scripts/wiki-refresh.mjs --stale` is clean.
- [x] T014 **Record the test count**: run, from the repository root,
  `node scripts/backlog.mjs record-tests --spec specs/018-pdlc-stage-hook-by-role --point close-out`, and record the
  count, the delta and the exit code here.
  - **Recorded**: 1997 test declarations at `a65bf45`, 1993 at the merge base `a90584f` (+4), exit 0, nothing posted
    (not from a proposal)
- [x] T015 **Open the PR** from a real branch (`openwiki/runbooks/ci.md`):
  1. `git push origin HEAD:018-pdlc-stage-hook-by-role`
  2. `node scripts/forge-pr.mjs open --head 018-pdlc-stage-hook-by-role --title "…" --body-file <file>`
  3. `node scripts/ci-status.mjs watch --pr <n>`, until it exits 0
  4. `node scripts/forge-pr.mjs merge <n> --expect-head <full sha>` (only when the maintainer asks)

  Tick this task in the branch's last commit and quote the branch and the PR number. **Opened**: branch `018-pdlc-stage-hook-by-role`, PR #113. CI evidence goes in the PR's
  closing comment, never here.

---

## Dependencies & Execution Order

- T001 → T002 → T003 → (T004 ∥ T005) → T006 → T007 → (T008 ∥ T009 ∥ T010) → T011 → T012 → T013 → T014 → T015
- US2 depends on US1's T006 (its RED is a mutation of T006's rule). US3 depends on nothing in the code, except T010's
  version, which must match T009.

## Parallel Example

```bash
Task: "T004 runner test on mcm-like/"
Task: "T005 start_spec acceptance on mcm-like/"
```

## Implementation Strategy

MVP is US1 (T003 to T006): it alone unblocks MCM. US2 proves the guard did not weaken. US3 makes the rule learnable.
All three ship in one PR, because a failure in any of them would point to the same one-line rule
(`openwiki/process/pull-request-batching.md`).
