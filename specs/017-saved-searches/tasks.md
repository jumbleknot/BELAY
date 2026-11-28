---

description: "Task list for feature 017: Saved searches (domain package)"
---

# Tasks: Saved searches

**Input**: Design documents from `/specs/017-saved-searches/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/saved-searches-api.md, quickstart.md

**Tests**: REQUIRED (constitution "Test-Driven Development"). Test tasks carry the scenarios they cover and a
**Verify RED** command; each paired implementation task carries a **Verify GREEN** command
(`docs/templates/feature-test-tasks-template.md`). Config and documentation tasks use "Done when".

**Scope**: the saved-search rules only, in `packages/saved-searches/` (plan.md, Complexity Tracking). No service, UI or
storage.

**Test command**: every Verify step runs the single test file directly, with node's flags before the path:
`node --test packages/saved-searches/tests/unit/saved-searches.test.mjs`. A `--test-name-pattern` goes BEFORE the path.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)

---

## Phase 1: Setup (Shared Infrastructure)

- [X] T001 Create the package skeleton:
  - `packages/saved-searches/package.json`: `@belay/saved-searches`, `"private": true`, `"type": "module"`,
    `"engines": { "node": ">=20" }`, no dependencies, and no `packageManager` field (ADR-0001)
  - `packages/saved-searches/project.json`: Nx project `saved-searches`, with targets:
    - `lint`: `node --check` on `src/saved-searches.mjs`
    - `test`: `node scripts/lib/node-test-with-results.mjs "{args.results}" --test "packages/saved-searches/tests/unit/*.test.mjs"`,
      `forwardAllArgs: false`, as `pdlc:integration` does
  - `packages/saved-searches/README.md`: what the package is for, that it is the domain core only (plan.md), and its
    two Nx targets
  - `packages/saved-searches/src/saved-searches.mjs`: an empty module
  - `pnpm install` (not frozen) to add the workspace importer to `pnpm-lock.yaml`. This is the only lockfile change:
    no package is added

  - **Done when**: `pnpm nx show project saved-searches` lists `lint` and `test`; `pnpm nx run saved-searches:lint`
    exits 0; `git diff pnpm-lock.yaml` adds only the `packages/saved-searches` importer; `CI=true pnpm install
    --frozen-lockfile` then passes
  - **Done 2026-11-28, as built**: both targets listed, lint exits 0, frozen install passes. Deviation: `pnpm install`
    left `pnpm-lock.yaml` unchanged. pnpm 12 lists no importer for a workspace package with no dependencies (only
    `mcp-servers/pdlc` appears), so there is no lockfile change at all
- [X] T002 **Doc-impact sweep** (constitution "Documentation"). This feature renames, removes or redefines nothing. It
  **adds** the Nx project `saved-searches` (targets `saved-searches:lint` and `saved-searches:test`), two
  `guardrails` steps, and an outcomes target in `scripts/feature-merged.config.json`. So the searches look for every
  current-procedure document that lists CI's targets or the outcome targets.

  Command (run 2026-11-28, at `fb6e5b9`):
  `git grep --untracked -n -F "<term>" -- '*.md' ':!specs/' ':!docs/proposals/' ':!docs/decisions/'`

  Terms and hits:
  - `saved-searches`: no hits
  - `packages/`: the layout and SDD-gate lists (`AGENTS.md:8`, `docs/repo-foundation-setup.md:88`,
    `openwiki/INSTRUCTIONS.md:98`, `openwiki/invariants/nx-task-runner.md:56`,
    `openwiki/process/spec-driven-development.md:54`, `openwiki/projects/repository.md:43`, the constitution). No
    change: they describe the folder, which already exists. The `docs/runbooks/ci.md:109` and speckit-implement skill
    hits are unrelated
  - `pdlc:integration`, for the lists of CI's targets:
    - `AGENTS.md:17` ("CI's targets before every push") → T018
    - `docs/runbooks/ci.md:60`, `:85` (the guardrails step list and the local-run block) → T018
    - `openwiki/invariants/feature-validation-checklist.md:25`, `:44` (canonical) → T018
    - `openwiki/invariants/nx-task-runner.md:31`, `:35` (canonical) → T018
    - `openwiki/runbooks/ci.md:26`, `:28` (derived from `docs/runbooks/ci.md`; refresh with `wiki-refresh`) → T018
    - `docs/runbooks/pdlc.md`, `mcp-servers/pdlc/README.md`, `openwiki/runbooks/pdlc.md`,
      `openwiki/decisions/adr-0006-pdlc-spec-intake.md`, `openwiki/invariants/testing-tiers.md`,
      `openwiki/invariants/secrets-management.md`: no change. They describe the pdlc server's own tiers, not CI's list
- [X] T003 **Record the test baseline** (feature 016, FR-040): before T005, run
  `node scripts/backlog.mjs record-tests --spec specs/017-saved-searches --point baseline` and record the count, the
  commit and the exit code here. The spec came from proposal item #88, so the baseline is also commented on #88
  - **Done 2026-11-28**: 1989 test declarations at `246e789`; "posted on proposal #88"; exit 0

---

## Phase 2: Foundational (Blocking Prerequisites)

- [X] T004 Test the collection basics in `packages/saved-searches/tests/unit/saved-searches.test.mjs`:
  - `SAVED_SEARCH_LIMIT` is 25;
  - `createCollection(owner)` has the owner, no searches and `nextId` 1;
  - `SavedSearchError` is an `Error` with a `code`;
  - `createCollection('')` is refused `invalid_collection`.

  Cites `data-model.md` Saved-search collection `.ownerId`, `.nextId` and `.searches`.
  - **Scenarios covered**: FR-008 (the limit value), the data model's collection rules
  - **Verify RED**: `node --test packages/saved-searches/tests/unit/saved-searches.test.mjs` → expected: failing —
    `does not provide an export named` (the module is empty)
- [X] T005 Implement `SAVED_SEARCH_LIMIT`, `SavedSearchError` and `createCollection` in
  `packages/saved-searches/src/saved-searches.mjs`, plus a shared owner check (`not_owner`, research R5) that the story
  tasks use. Prerequisite: T004 verified RED
  - **Verify GREEN**: `node --test packages/saved-searches/tests/unit/saved-searches.test.mjs` → expected: 0 failures
  - **Done 2026-11-28**: RED was 1 failing (`does not provide an export named 'SAVED_SEARCH_LIMIT'`); GREEN 4/0/0. The
    owner check moved to T007, the first code that uses it, so no unused function was committed

**Checkpoint**: the collection type exists; the stories can start.

---

## Phase 3: User Story 1 - Save and rerun a search (Priority: P1) 🎯 MVP

**Goal**: save the current filters under a name, list them, and run one in one action.

**Independent Test**: save filters, list them, run the saved search, and get the same result as calling the search
function with those filters directly.

- [X] T006 [US1] Tests in `packages/saved-searches/tests/unit/saved-searches.test.mjs`:
  - save then list shows `{ id, name }` in saved order;
  - `saveSearch` does not change its input collection;
  - `runSearch` passes the stored filters to the caller's search function and returns its result unchanged, so items
    removed since the save do not come back;
  - the 26th save is refused `limit_reached`, with a message that says to delete one first;
  - a blank name is refused `name_required`, and names are trimmed;
  - a duplicate name in a different case is refused `name_taken`;
  - another user's save, list and run are refused `not_owner`;
  - an unknown id is refused `not_found`;
  - `fromJSON(JSON.parse(JSON.stringify(toJSON(c))))` deep-equals `c`;
  - `fromJSON` refuses a value with 26 searches, a duplicate id or a blank name, with `invalid_collection`.

  Cites `data-model.md` Saved search `.id`, `.name` and `.filters`, and Saved-search collection `.searches`
  (length 0 to 25).
  - **Scenarios covered**: US1-AC1, US1-AC2, US1-AC3, FR-001, FR-002, FR-003, FR-005, FR-006 (SC-003), FR-008,
    FR-009, and the edge cases for an empty name, a duplicate name, removed items and sign-out
  - **Verify RED**: `node --test packages/saved-searches/tests/unit/saved-searches.test.mjs` → expected: the T006
    tests fail — `does not provide an export named 'saveSearch'`
- [X] T007 [US1] Implement `saveSearch`, `listSearches`, `runSearch`, `toJSON` and `fromJSON` in
  `packages/saved-searches/src/saved-searches.mjs` (research R2, R3, R4, R6, R7; contracts/saved-searches-api.md).
  Prerequisite: T006 verified RED
  - **Verify GREEN**: `node --test packages/saved-searches/tests/unit/saved-searches.test.mjs` → expected: 0 failures
  - **Done 2026-11-28**: RED: the file failed to load (`does not provide an export named 'fromJSON'`); GREEN 14/0/0.
    The owner check from T005 landed here

**Checkpoint**: User Story 1 works on its own.

---

## Phase 4: User Story 2 - Manage saved searches (Priority: P2)

**Goal**: rename and delete the user's own saved searches.

**Independent Test**: rename one and see the new name in the list; delete one and see it gone.

- [X] T008 [US2] Tests in `packages/saved-searches/tests/unit/saved-searches.test.mjs`:
  - rename shows the new name in the list;
  - renaming to another search's name is refused `name_taken`;
  - renaming a search to its own name in a different case is allowed;
  - delete removes the search, and the next save does not reuse its id;
  - both are refused `not_found` for an unknown id and `not_owner` for another user;
  - neither changes its input collection.

  Cites `data-model.md` Saved search `.id` (never reused) and `.name`.
  - **Scenarios covered**: US2-AC1, US2-AC2, FR-004, FR-005
  - **Verify RED**: `node --test packages/saved-searches/tests/unit/saved-searches.test.mjs` → expected: the T008
    tests fail — `does not provide an export named 'renameSearch'`
- [X] T009 [US2] Implement `renameSearch` and `deleteSearch` in `packages/saved-searches/src/saved-searches.mjs`.
  Prerequisite: T008 verified RED
  - **Verify GREEN**: `node --test packages/saved-searches/tests/unit/saved-searches.test.mjs` → expected: 0 failures
  - **Done 2026-11-28**: RED: the file failed to load (`does not provide an export named 'deleteSearch'`); GREEN 19/0/0

**Checkpoint**: User Stories 1 and 2 both work.

---

## Phase 5: User Story 3 - First-time experience (Priority: P3)

**Goal**: a user with no saved searches gets an explanation.

**Independent Test**: an empty collection gives the explanatory message, and a non-empty one gives `null`.

- [X] T010 [US3] Tests in `packages/saved-searches/tests/unit/saved-searches.test.mjs`:
  - `emptyStateMessage` on a new collection is a non-empty string that mentions saving the current filters;
  - after one save it is `null`;
  - another user is refused `not_owner`.
  - **Scenarios covered**: US3-AC1, FR-007
  - **Verify RED**: `node --test packages/saved-searches/tests/unit/saved-searches.test.mjs` → expected: the T010
    tests fail — `does not provide an export named 'emptyStateMessage'`
- [X] T011 [US3] Implement `emptyStateMessage` in `packages/saved-searches/src/saved-searches.mjs`. Prerequisite: T010
  verified RED
  - **Verify GREEN**: `node --test packages/saved-searches/tests/unit/saved-searches.test.mjs` → expected: 0 failures
  - **Done 2026-11-28**: RED: the file failed to load (`does not provide an export named 'emptyStateMessage'`); GREEN
    21/0/0

**Checkpoint**: all three stories work.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T012 Test the CI wiring first. Update both guards at the cause, so each asserts the new premise:
  - `scripts/__tests__/feature-merged-workflow.guard.test.mjs`: `TEST_TARGETS` gains `saved-searches:test`, so the
    config and `guardrails` must both list it;
  - `scripts/__tests__/guardrails-workflow.test.mjs`: a new test asserts `saved-searches:lint` then
    `saved-searches:test --results=target/test-results/saved-searches-test.jsonl`, both wrapped by `ci-log-step.sh`,
    after `pdlc:integration` and before the outcomes step.
  - **Verify RED**: `node --test scripts/__tests__/feature-merged-workflow.guard.test.mjs scripts/__tests__/guardrails-workflow.test.mjs`
    → expected: failing — `guardrails runs the … test targets` and the new step assertion
  - **Done 2026-11-28**: RED 21 passed, 3 failed, 0 skipped: `guardrails runs the four test targets`, the new step
    order test, and the step-count test (`the contract defines exactly fourteen steps`; the count went from 12 to 14,
    a third guard updated at the cause that this task did not name)
- [X] T013 Wire CI:
  - `.forgejo/workflows/guardrails.yml`: add the two steps (`guardrails-saved-searches-lint`,
    `guardrails-saved-searches-test`), placed where T012 asserts;
  - `scripts/feature-merged.config.json`: add `{ "target": "saved-searches:test", "report": "saved-searches-test.jsonl" }`.

  Prerequisite: T012 verified RED
  - **Verify GREEN**: the T012 command → expected: 0 failures; then `pnpm nx run scripts:test` passes with 0 skipped
  - **Done 2026-11-28**: GREEN 24/0/0; `pnpm nx run scripts:test --skip-nx-cache` 1663 passed, 0 failed, 0 skipped.
    No openwiki page cites `guardrails.yml` or the config as its `resource` (`wiki-refresh.mjs --stale` printed nothing)
- [X] T014 Write the package README in `packages/saved-searches/README.md`: the exported operations and error codes as
  a link to `specs/017-saved-searches/contracts/saved-searches-api.md`, and the scope note
  - **Done when**: the README names both Nx targets and links the contract
  - **Done 2026-11-28**: both targets named; the contract linked; the six error codes listed
- [X] T015 **Close-out re-search**: re-run T002's searches. Nothing was renamed, so check only that every list of CI's
  targets found in T002 now includes `saved-searches:lint` and `saved-searches:test`
  - **Done when**: the result is recorded here
  - **Done 2026-11-28**: re-ran the `pdlc:integration` search. All five T002 lists now include both targets
    (T018). The search also found one list T002 missed: `openwiki/invariants/testing-tiers.md`, the canonical
    "what gates a merge" table, which had no row for the new gating tier. It now has one. The other new hits only name a
    `pdlc` target in passing (ADR-0005/0006, the pdlc runbook and README, secrets-management) and need no change
- [X] T016 Run [quickstart.md](quickstart.md) §1, and CI's targets (`scripts:lint`, `scripts:test`, `pdlc:lint`,
  `pdlc:test`, `pdlc:integration`, `saved-searches:lint`, `saved-searches:test`)
  - **Done when**: each passes with 0 failed and 0 skipped, and the counts are recorded here
  - **Done 2026-11-28** at `6842ab5`, each with `--skip-nx-cache`. Passed, failed, skipped:
    - `scripts:lint`: exit 0
    - `scripts:test`: 1663/0/0
    - `pdlc:lint`: exit 0
    - `pdlc:test`: 417/0/0, after `mkdir coverage` (item #94)
    - `pdlc:integration`: 21/0/0
    - `saved-searches:lint`: exit 0
    - `saved-searches:test`: 21/0/0. With `--results=target/test-results/saved-searches-test.jsonl` it wrote 21 lines,
      the report the outcomes step reads
- [X] T017 **Record the test count** (feature 016, FR-040), after the last code commit and immediately before opening
  the PR: run `node scripts/backlog.mjs record-tests --spec specs/017-saved-searches --point close-out` and record the
  count, the delta since the merge base and the exit code here
  - **Done 2026-11-28** at `d233fb4`: 2011 test declarations; 1989 at the merge base `f336b41` (+22: the package's 21
    and the new guardrails step test); posted on proposal #88; exit 0
- [X] T018 [P] Update the documents that list CI's targets (T002 hits) so they include `saved-searches:lint` and
  `saved-searches:test`:
  - `AGENTS.md:17`;
  - `docs/runbooks/ci.md` (the step list and the local-run block);
  - `openwiki/invariants/feature-validation-checklist.md`;
  - `openwiki/invariants/nx-task-runner.md`;
  - `openwiki/runbooks/ci.md`, refreshed with `node scripts/wiki-refresh.mjs --diff/--record` because its
    `resource` changed.
  - **Done when**: `node scripts/wiki-refresh.mjs --stale` prints nothing, and `pnpm nx run scripts:lint` passes
  - **Done 2026-11-28**: all five updated. `docs/runbooks/ci.md` also renumbered its step list (11–14) and its
    `Steps 3 to 13` and `step 13` references. `nx-task-runner.md` gained a `saved-searches` targets table, and the
    validation checklist gained a `packages/saved-searches/` line. `openwiki/runbooks/ci.md` recorded; `--stale`
    printed nothing; `scripts:lint` exit 0
- [X] T019 **Open the PR** from a real branch, with the repository's PR tools (`docs/runbooks/ci.md`):
  1. `git push origin HEAD:017-saved-searches`
  2. `node scripts/forge-pr.mjs open --head 017-saved-searches --title "Feature 017: Saved searches (proposal item #88)" --body-file <file>`
  3. `node scripts/ci-status.mjs watch --pr <n>`, until it exits 0
  4. `node scripts/forge-pr.mjs merge <n> --expect-head <full sha>`, only after the operator says yes

  Tick this task in the branch's LAST commit and quote the branch and the PR number. CI evidence goes in the PR's
  closing comment, never here. The merge is feature 016's quickstart §4
  - **Done 2026-11-28**: branch `017-saved-searches`, PR #102. Step 4 (the merge) waits for the operator's yes

---

## Dependencies & Execution Order

- Setup (T001 to T003) → Foundational (T004, T005) → US1 (T006, T007) → US2 (T008, T009) → US3 (T010, T011) →
  Polish (T012 to T019).
- All story tests and code share one test file and one module, so the stories run one after another, not in parallel.
- T012 must be verified RED before T013. T017 comes after the last code commit, and T019 is last.

### Parallel Opportunities

- T018 (docs) can run beside T012 to T014, because it touches different files.
- Nothing else is parallel: the module and its test file are shared.

## Parallel Example

```bash
Task: "T018 Update the documents that list CI's targets"
Task: "T014 Write the package README"
```

## Implementation Strategy

- **MVP**: Phases 1 to 3 (User Story 1: save, list and run, with the limit, ownership and the round-trip).
- Then US2 and US3, each a small addition to the same module, and then the CI wiring and the docs.

## Notes

- A Verify RED with 0 failures means the test passes trivially; fix the test before implementing.
- Commit after each RED/GREEN pair. Watch the skip count: a skip is not a pass.
