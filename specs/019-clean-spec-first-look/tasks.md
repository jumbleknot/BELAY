---

description: "Tasks: a clean spec from the first look"
---

# Tasks: A clean spec from the first look

**Input**: Design documents from `specs/019-clean-spec-first-look/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/start-and-pane.md

**Tests**: REQUIRED (constitution "Test-Driven Development"). TDD checkpoint format per
`docs/templates/feature-test-tasks-template.md`. Documentation and config tasks use "Done when".

Commands run from `mcp-servers/pdlc/` unless stated. Node's own flags go **before** the file path.

## Phase 1: Setup

- [x] T001 **Doc-impact sweep**. Terms: `followed by its body`, `plus the body`, `Input line filled`,
  `Input line already`, `Proposal #<n>: <title>`, `fillTemplate`, `template_resolved`. Command, per term:
  `git grep --untracked -n -F "<term>" -- '*.md' ':!specs/' ':!docs/proposals/' ':!docs/decisions/'`
  - `mcp-servers/pdlc/skill/proposal-intake/SKILL.md:95` ("writes `spec.md` with the Input line filled from the
    proposal") → T011
  - `.claude/skills/forgejo-issues/SKILL.md:93-97` (the pick-up input) → T013: the input is unchanged, but the line
    must say the Input line keeps only the first line
  - `docs/runbooks/backlog.md:123` (the pick-up) → T013, same reason
  - `.claude/skills/speckit-belay-spec-stage/SKILL.md:14`: no change: it describes the pick-up *input*, which is
    unchanged, and reads only the number
  - `openwiki/process/spec-driven-development.md:30` [canonical]: no change: it describes the input, which is unchanged
  - `openwiki/runbooks/backlog.md:46`: derived from `docs/runbooks/backlog.md`, so refreshed in T015
  - `fillTemplate`, `template_resolved`, `plus the body`, `Input line already`: no doc hits outside `specs/`
- [x] T002 **Record the test baseline**: run, from the repository root,
  `node scripts/backlog.mjs record-tests --spec specs/019-clean-spec-first-look --point baseline`, and record the
  count, the commit and the exit code here.
  - **Recorded**: 1997 test declarations at `471c204`, exit 0, posted on proposal #114

---

## Phase 2: Foundational

None: both stories use existing modules.

---

## Phase 3: User Story 1 — the pane shows no spec until there is one (P1) 🎯 MVP

**Goal**: FR-001 to FR-004. **Independent Test**: after `start_spec`, the pane's `spec.md` entry is
`{ drafting: true, content: '' }`; after a `write_spec_file`, it is the draft.

### Tests (write first, see them fail)

- [x] T003 [P] [US1] In `tests/unit/spec-tools.test.mjs`, add "the pane shows a just-started spec as being drafted,
  and the draft as soon as it is written (019 US1-AC1, US1-AC2, US1-AC3)": `start_spec`, then `show_document` (kind
  `spec`) and `read_pane_document` both give `spec.md` as `{ path: 'spec.md', content: '', drafting: true }`, while
  `get_spec` returns the real template content. After `write_spec_file` of `spec.md`, both pane calls return the
  draft with no `drafting`. Also add "a spec whose state has no scaffold fingerprint is shown as today (019
  US1-AC4)": delete `scaffold_sha256` from the state file, and `show_document` returns the real content.
  - **Scenarios covered**: US1-AC1, US1-AC2, US1-AC3, US1-AC4
  - **Verify RED**: `node --test --test-name-pattern="being drafted|scaffold fingerprint" tests/unit/spec-tools.test.mjs`
    → expected: the first fails (no `drafting`); the second passes before the change by design (today's behaviour)
  - **Observed RED**: the masking test failed (`spec.md` came back with the template); US1-AC4 passed, as designed.
    The page test went into `document-pane-behaviour.test.mjs` (the page run against a fake DOM), a stronger check
    than the page-source assertion planned for T004.
- [x] T004 [P] [US1] In `tests/unit/document-pane-page.test.mjs`, add "a drafting spec file shows the notice, with no
  editor": the page's script renders a file with `drafting: true` as a notice containing "being drafted in the chat"
  and creates no textarea for it (assert on the page source, as the file's other tests do).
  - **Scenarios covered**: US1-AC1
  - **Verify RED**: `node --test --test-name-pattern="drafting spec file" tests/unit/document-pane-page.test.mjs` →
    expected: 1 failing (no notice in the page)

### Implementation

- [x] T005 [US1] In `src/spec-lifecycle.mjs`, `start`: after writing `spec.md`, record
  `scaffold_sha256` (data-model.md, spec state file `scaffold_sha256`) with `worktree.update`, in the same update as
  `proposal_updated_at_start`.
- [x] T006 [US1] In `src/document-pane.mjs`, add `paneFiles(state, list)`, which masks `spec.md` per data-model.md
  "Pane spec file", and use it in `show` and `read` for kind `spec`. (Prerequisite: T003 verified RED.)
  - **Verify GREEN**: the T003 command → expected: 0 failures
- [x] T007 [US1] In `ui/document-pane.html`, render a file with `drafting: true` as the notice from
  contracts/start-and-pane.md, with no textarea, no formatting controls and no section links. Save collects only
  textareas, so it sends nothing for it. (Prerequisite: T004 verified RED.)
  - **Verify GREEN**: the T004 command → expected: 0 failures
  - **Observed GREEN**: `document-pane-behaviour.test.mjs` 17/17; a `.drafting` style was added for the notice

---

## Phase 4: User Story 2 — the Input line names the proposal without copying it (P1)

**Goal**: FR-005 to FR-009. **Independent Test**: `start_spec`'s `spec.md` has
`**Input**: User description: "Proposal #<n>: <title>"` and no body; the result carries `proposal`.

### Tests (write first, see them fail)

- [x] T008 [US2] In `tests/unit/spec-tools.test.mjs`, update the assertion at the old line 76 (it asserts the body on
  the Input line, the premise this feature changes) to assert the new premise: the Input line is exactly
  `**Input**: User description: "Proposal #<n>: Proposal: Pane probe"`, the file contains none of the proposal's body
  headings (`### Problem`), and the result's `proposal` has that title and the body. Add the edge case: an empty body
  gives the same Input line. In `tests/integration/spec-lifecycle.integration.test.mjs`, assert the integration spec's
  Input line is one line with no `### Problem`.
  - **Scenarios covered**: US2-AC1, US2-AC2
  - **Verify RED**: `node --test --test-name-pattern="start_spec" tests/unit/spec-tools.test.mjs` → expected: the
    updated test fails (the body is on the Input line; no `proposal` in the result)
  - **Observed RED**: the updated FR-003 test and the empty-body case both failed on the old Input line. After T009 the
    contract-shape guard (`returns the contract shape`) failed on the new `proposal` key, and was updated to assert the
    new shape (a guard is updated at the cause, never deleted).

### Implementation

- [x] T009 [US2] In `src/spec-lifecycle.mjs`, `fillTemplate` fills `$ARGUMENTS` with `Proposal #<n>: <title>` only.
  `start` returns `proposal: { title, body }`. Update the comment. (Prerequisite: T008 verified RED.)
  - **Verify GREEN**: the T008 command and `pnpm nx run pdlc:integration --output-style=static` → expected: 0 failures
- [x] T010 [US2] Update the `start_spec` description in `src/tool-contract.mjs` to say the Input line names the
  proposal and the result carries its text. In `specs/016-pdlc-spec-intake/contracts/tools.md`, amend the `start_spec`
  row ("amended by feature 018" style, linking contracts/start-and-pane.md).
  - **Done when**: `pnpm nx run pdlc:test` passes (the tool-contract tests pin descriptions only by shape)
- [x] T011 [US2] In `skill/proposal-intake/SKILL.md` §7 and §8: `start_spec` writes the Input line naming the
  proposal, and the pane shows "being drafted" until the first write. Write the spec from `start_spec`'s `proposal`
  (on resume, `get_proposal`), and keep the Input line as written.
  - **Done when**: the skill's tests (`tests/unit/skill-*.test.mjs`) pass
- [x] T012 [US2] Registered local edit to `.claude/skills/speckit-specify/SKILL.md`: a paragraph, under the Outline's
  first lines, headed **Proposal pick-up: the Input line names the proposal only**. When the description's first line
  is `Proposal #<n>: <title>`, the spec's Input line is that line alone and the rest is the feature description. Add
  its `LOCAL_EDITS` entry (marker: that heading) in `scripts/check-speckit-overrides.mjs`, and row 2c in
  `docs/runbooks/spec-kit.md`.
  - **Verify RED**: `node scripts/check-speckit-overrides.mjs` after the skill edit alone → expected: fails
    `unregistered-edit` naming the file
  - **Verify GREEN**: after the registration and the row → expected: passes
  - **Observed**: RED `unregistered-edit` naming the file; GREEN "3 registered local edit(s) in place". The runbook's
    "rows 2a and 2b" now reads "rows 2a to 2c".
- [x] T013 [P] [US2] In `.claude/skills/forgejo-issues/SKILL.md` (pick-up step 3) and `docs/runbooks/backlog.md` (line
  123), say that the spec's Input line keeps only `Proposal #<n>: <title>`, and the body is the description.
  - **Done when**: both say so

---

## Phase 5: Polish

- [x] T014 [P] Bump `mcp-servers/pdlc/package.json`, `manifest.json`, and the pane's footer and `appInfo` in
  `ui/document-pane.html`, to 0.2.8. In `docs/runbooks/pdlc.md`, describe the "being drafted" tab and the Input line
  where the spec step is described, and set the hand-off's minimum version to 0.2.8.
  - **Done when**: the `document-pane` version tests pass
- [x] T015 Refresh each `openwiki/` page whose resource changed (`--stale` lists them; expected: `runbooks/backlog.md`,
  `runbooks/spec-kit.md`, `runbooks/pdlc.md`) with the `wiki-refresh` skill.
  - **Done when**: `node scripts/wiki-refresh.mjs --stale` is clean
- [x] T016 **Close-out re-search**: re-run T001's searches. Every hit stating current procedure is right, or justified.
  - **Result**: `followed by its body` remains in `speckit-belay-spec-stage/SKILL.md:14` and `docs/runbooks/backlog.md:123`;
    both describe the pick-up *input*, which is unchanged, and the runbook now adds the Input-line rule. No other hits.
- [x] T017 Run, from the repository root, `node scripts/check-speckit-overrides.mjs`, then `scripts:lint`,
  `scripts:test`, `pdlc:lint`, `pdlc:test` and `pdlc:integration` (all `--output-style=static`). Read the skip counts.
  - **Result**: override gate passed; `scripts:lint` ok; `scripts:test` 1665/1665; `pdlc:lint` ok; `pdlc:test` 426/426;
    `pdlc:integration` 21/21; 0 skipped in each. `wiki-refresh --stale` clean (3 pages refreshed).
- [x] T018 **Record the test count**: `node scripts/backlog.mjs record-tests --spec specs/019-clean-spec-first-look
  --point close-out`, from the repository root. Record the count, the delta and the exit code here.
  - **Recorded**: 2001 test declarations at `e7af693`, 1997 at the merge base `323306b` (+4), exit 0, posted on proposal #114
- [x] T019 **Open the PR** from a real branch (`openwiki/runbooks/ci.md`):
  1. `git push origin HEAD:019-clean-spec-first-look`
  2. `node scripts/forge-pr.mjs open --head 019-clean-spec-first-look --title "…" --body-file <file>`
  3. `node scripts/ci-status.mjs watch --pr <n>`, until it exits 0
  4. `node scripts/forge-pr.mjs merge <n> --expect-head <full sha>` (only when the maintainer asks)

  Tick this task in the branch's last commit and quote the branch and the PR number. **Opened**: branch `019-clean-spec-first-look`, PR #115. CI evidence goes in the PR's
  closing comment, never here.

---

## Dependencies & Execution Order

- T001 → T002 → US1 (T003 ∥ T004 → T005 → T006, T007) → US2 (T008 → T009 → T010, T011; T012 ∥ T013) → T014 → T015 →
  T016 → T017 → T018 → T019
- US1 and US2 touch `spec-lifecycle.mjs` and `spec-tools.test.mjs` both, so they run in sequence, not in parallel.

## Parallel Example

```bash
Task: "T003 pane masking tests in spec-tools.test.mjs"
Task: "T004 page notice test in document-pane-page.test.mjs"
```

## Implementation Strategy

MVP is US1: it fixes the moment the author reported. US2 removes the proposal copy from every spec on both routes. Both
ship in one PR, because each changes how a spec begins, and a failure in either points to the same start step
(`openwiki/process/pull-request-batching.md`).
