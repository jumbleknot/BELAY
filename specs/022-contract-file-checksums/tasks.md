---

description: "Tasks: the setup check verifies an adopter's copied contract files"
---

# Tasks: The setup check verifies an adopter's copied contract files

**Input**: Design documents from `specs/022-contract-file-checksums/`

**Tests**: REQUIRED, TDD checkpoint format per `docs/templates/feature-test-tasks-template.md`. Commands run from the
repository root unless stated.

## Phase 1: Setup

- [ ] T001 **Doc-impact sweep**. Terms: `check_setup`, `out_of_step`, `byte-identical`, `copied`. Command:
  `git grep -n -F "<term>" -- '*.md' ':!specs/' ':!docs/proposals/' ':!docs/decisions/'`. Record each hit and its task.
- [ ] T002 **Record the test baseline**:
  `node scripts/backlog.mjs record-tests --spec specs/022-contract-file-checksums --point baseline`.

## Phase 2: User Story 2 — the list cannot go stale (P1)

- [ ] T003 [US2] Write `mcp-servers/pdlc/tests/unit/contract-manifest.test.mjs`: `computeManifest(repo root)` equals
  the committed `contract/library-files.json` (data-model.md LibraryList.files); CRLF and LF text hash the same;
  a stale list's failure message names the file and the `--write` command (US2-AC1).
  - **Verify RED**: `cd mcp-servers/pdlc && node --test tests/unit/contract-manifest.test.mjs` → expected: fails
    (module missing)
- [ ] T004 [US2] Implement `mcp-servers/pdlc/scripts/contract-manifest.mjs` (`computeManifest`, `--write`, `--check`)
  and generate `contract/library-files.json`.
  - **Verify GREEN**: same command → expected: all pass
- [ ] T005 [US2] Add the inputs to `pdlc:test` in `mcp-servers/pdlc/project.json` (research R2). **Done when**: after a
  cached run, touching `scripts/lib/proposal-marker.mjs` makes `pdlc:test` run again (US2-AC2).

## Phase 3: User Story 1 — `check_setup` names the copies (P1)

- [ ] T006 [US1] In `mcp-servers/pdlc/tests/unit/setup-check.test.mjs`: all copies present → all `in_step`, no warning
  (US1-AC1); one changed and one missing → named, warning, `ok` unchanged (US1-AC2); a CRLF copy is in step (US1-AC3);
  a refused read → `unchecked`. Update the exact-shape assertions to include `contract_files`.
  - **Verify RED**: `cd mcp-servers/pdlc && node --test tests/unit/setup-check.test.mjs` → expected: new tests fail
- [ ] T007 [US1] Implement in `src/setup-check.mjs` (data-model.md ContractFilesReport); update the description in
  `src/tool-contract.mjs` and the skill's `check_setup` step.
  - **Verify GREEN**: same command → expected: all pass

## Phase 4: Polish

- [ ] T008 [P] `docs/runbooks/pdlc.md` (hand-off: what `check_setup` verifies, how to fix a mismatch, how BELAY
  regenerates the list) and `specs/014-pdlc-proposal-intake/contracts/tools.md` (amended by 022). **Done when**: FR-004.
- [ ] T009 Bump to 0.2.10 (`package.json`, `manifest.json`, pane footer and `appInfo`, the hand-off minimum).
- [ ] T010 Refresh each page `node scripts/wiki-refresh.mjs --stale` lists.
- [ ] T011 Run `scripts:lint`, `scripts:test`, `pdlc:lint`, `pdlc:test`, `pdlc:integration` (`--output-style=static`)
  and the quickstart. **Done when**: all pass with 0 skipped.
- [ ] T012 **Record the test count**: `node scripts/backlog.mjs record-tests --spec specs/022-contract-file-checksums
  --point close-out`.
- [ ] T013 **Open the PR** from a real branch (`openwiki/runbooks/ci.md`).
