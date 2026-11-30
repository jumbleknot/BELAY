# Feature Specification: Proposal intake that finds the right spec in every adopting repository

**Feature Branch**: `020-adopter-spec-resolution`

**Created**: 2026-11-30

**Status**: Draft

**Input**: User description: "Proposal #117: Proposal: Proposal intake that finds the right spec in every adopting repository"

## Background

MCM adopted BELAY's proposal intake (MCM feature 108) and reported what it hit in backlog item #116. Four of the
reported problems are real in BELAY's code:

- **Close-on-merge** finds a merged branch's spec at `specs/<last part of the branch name>/`. A feature shipped in
  two pull requests has a second branch (for example `108-proposal-intake-outcomes`) that matches no folder, so that
  merge is skipped without a word. The first merge closes the proposal even when only part of the feature has merged.
- **Before planning**, the hook that tells Spec Kit which spec to plan trusts a `.specify/feature.json` naming any
  existing spec ahead of the branch. A repository that committed that file before Spec Kit started ignoring it carries,
  on every branch cut from `main`, a pointer to the previous feature. A leftover local copy does the same.
- **Spec numbering** from Claude Desktop runs the repository's own Spec Kit branch script, which reads a branch such
  as `chore/1129-security-cadence` as feature 1129. Any repository that names item branches `<type>/<item>-<slug>`
  gets a wrong spec number. That script is Spec Kit's, so the fix belongs upstream; the setup check can warn.
- **The setup check** compares label names only and skips `status/bot-managed`, and nothing says so.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A feature merged in several pull requests closes its proposal once, at the end (Priority: P1)

A maintainer ships a feature from two branches that share its number. The first pull request's title ends in
`[Partial Feature]`; when it merges, the proposal gets a "partly merged" comment and stays open at its stage. The
second ends in `[Full Feature]`; when it merges, the proposal is closed as today. Both merges find the feature's spec.

**Why this priority**: closing a proposal before its feature has merged is a wrong state change on the shared
tracker, and a skipped merge is silent.

**Independent Test**: run close-on-merge for a merge commit whose branch is `NNN-slug-outcomes` and whose spec folder
is `specs/NNN-slug/`, with each title marker.

**Acceptance Scenarios**:

1. **Given** a merge from branch `NNN-slug-part2` and a spec at `specs/NNN-slug/` naming an open proposal, **When**
   close-on-merge runs, **Then** it finds that spec.
2. **Given** that merge's pull request title ends in `[Partial Feature]`, **When** close-on-merge runs, **Then** it
   posts one "partly merged" comment, changes no label and leaves the proposal open; a re-run posts nothing more.
3. **Given** the title ends in `[Full Feature]`, **When** close-on-merge runs, **Then** it comments, moves the proposal
   to merged and closes it, as today.
4. **Given** a title with neither marker, **When** close-on-merge runs, **Then** it behaves as for `[Full Feature]`,
   and the closing comment says the title had no marker.
5. **Given** a branch whose number matches two spec folders and neither exactly, **When** close-on-merge runs,
   **Then** it writes nothing and logs that the spec is ambiguous.

---

### User Story 2 - Planning a feature branch plans that branch's spec (Priority: P1)

An Architect checks out feature branch `NNN-slug` and plans it. A `.specify/feature.json` (committed by an older Spec
Kit, or left over locally) names a different, existing spec. The planning hook plans `specs/NNN-slug/` anyway, rewrites
the local pointer, and says it replaced a stale one.

**Why this priority**: planning the wrong spec produces a plan for a different feature on this feature's branch.

**Independent Test**: on a branch `NNN-slug` with `specs/NNN-slug/spec.md` and a `feature.json` naming another existing
spec, run the hook.

**Acceptance Scenarios**:

1. **Given** the situation above, **When** the hook runs, **Then** it resolves `specs/NNN-slug`, rewrites
   `feature.json` and names the folder it replaced.
2. **Given** a branch `NNN-slug-part2` and only `specs/NNN-slug/`, **When** the hook runs, **Then** it resolves
   `specs/NNN-slug` by the feature number.
3. **Given** `SPECIFY_FEATURE_DIRECTORY` is set, **When** the hook runs, **Then** it uses that, as today.
4. **Given** a branch with no matching spec (for example `main`) and a `feature.json` naming an existing spec,
   **When** the hook runs, **Then** it uses `feature.json`, as today.

---

### User Story 3 - The setup check warns about a repository that will mis-plan or mis-number a spec (Priority: P2)

A maintainer of an adopting repository runs the setup check from Claude Desktop. It reports, as warnings that do not
change whether the repository is ready, a committed `.specify/feature.json`, and branches whose names contain `/` and
start their last part with a feature number when Spec Kit has no branch scope configured.

**Why this priority**: both problems are cheap to fix once known and costly when found after a spec is numbered or
planned wrongly.

**Independent Test**: run the setup check against a repository with each condition, and with neither.

**Acceptance Scenarios**:

1. **Given** `.specify/feature.json` exists on the default branch, **When** the check runs, **Then** it warns, names
   the file and says how to untrack it; `ok` is unchanged.
2. **Given** a branch `chore/1129-security-cadence` and no `branch_template` or `branch_prefix` in the Spec Kit git
   configuration, **When** the check runs, **Then** it warns and names that branch; `ok` is unchanged.
3. **Given** the same branch and a configured `branch_prefix`, **When** the check runs, **Then** it does not warn.
4. **Given** the branches cannot be listed, **When** the check runs, **Then** it says that branch names were not
   checked, rather than reporting nothing.

---

### User Story 4 - An adopter can find the rules without reading the code (Priority: P3)

The proposal contract states that the setup check compares label names only and skips `status/bot-managed`, so a
repository's colours and descriptions are its own. The hand-off guide lists three traps MCM hit.

**Independent Test**: read the hand-off guide and the `check_setup` contract.

**Acceptance Scenarios**:

1. **Given** the hand-off guide, **When** an adopter reads it, **Then** it states the label rule, the title markers,
   and the three traps: a missing report folder (node exits 7), ignore rules that drop copied files, and hand-added
   hooks dropped by `specify extension add`.

### Edge Cases

- A marker in the middle of a title does not count; only the end of the title does, ignoring case and trailing spaces.
- A timestamp-numbered branch (`YYYYMMDD-HHMMSS-slug`) is matched by its timestamp, as Spec Kit numbers it.
- An exact folder match always wins over a match by number.
- The merge commit subject is the fallback for the title when the forge cannot return the pull request.
- The suite-outcomes comment is posted for a partial merge as for a full one.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Close-on-merge MUST find the spec folder for a merged branch by the last part of its name, exactly if a
  folder has that name, otherwise by its leading feature number (or timestamp); several candidates MUST be refused
  with a log line and no write.
- **FR-002**: A merge whose pull request title ends in `[Partial Feature]` MUST post one "partly merged" comment on the
  proposal and change no label and no state. A re-run MUST NOT post a second.
- **FR-003**: A title ending in `[Full Feature]`, or carrying no marker, MUST close the proposal as today; with no
  marker the closing comment MUST say so.
- **FR-004**: The planning hook MUST resolve the spec in this order: `SPECIFY_FEATURE_DIRECTORY`, then the branch (as
  in FR-001), then `.specify/feature.json`. When the branch resolves and `feature.json` names another folder, it MUST
  rewrite `feature.json` and say which folder it replaced.
- **FR-005**: The setup check MUST report warnings, without changing `ok`, for a `.specify/feature.json` on the default
  branch, and for branches containing `/` whose last part starts with a feature number when no branch scope is
  configured. When branches cannot be listed it MUST say they were not checked.
- **FR-006**: The proposal contract and hand-off guide MUST state the label rule, the title markers and the three
  adoption traps.
- **FR-007**: Nothing in this feature may change Spec Kit-owned files.

### Key Entities

- **Title marker**: `[Partial Feature]` or `[Full Feature]` at the end of a pull request title, or none.
- **Setup warning**: a code and a sentence naming what was found and how to fix it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a two-branch feature, exactly one close happens, at the `[Full Feature]` merge, and both merges
  reach the spec.
- **SC-002**: With a stale `feature.json`, planning on a feature branch targets that branch's spec in 100% of runs.
- **SC-003**: Each condition in User Story 3 produces its warning; a clean repository produces none.
- **SC-004**: An adopter can answer "which label fields are checked?" and "how do I mark a partial merge?" from the
  hand-off guide alone.

## Assumptions

- A missing marker means the whole feature, so existing habits and older pull requests keep today's behaviour.
- The pull request tool is not changed to add the marker; the maintainer types it.
- Spec Kit's branch script is not patched here; reporting the problem upstream is the maintainer's call.
- MCM's repository is out of scope.
