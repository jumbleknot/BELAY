# Feature Specification: Changed code must be tested, and coverage cannot silently decline

**Feature Branch**: `025-changed-lines-coverage`

**Created**: 2026-12-10

**Status**: Draft

**Input**: User description: "MCM just implemented feature 114-test-coverage-gates. Take the approach and the learnings
and adapt for this repo, in the most efficient way."

## Background

BELAY already refuses a change that leaves a source module, or a project, below 70% of lines (feature 009). That rule
has three holes, which MCM's feature 114 closes for MCM:

- a large module can absorb an entirely untested new function and stay above 70%;
- a project at 93% can fall to 70% one change at a time, and nobody sees it;
- a new project, or an edit to the rule itself, can leave code unmeasured without anyone deciding so.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Changed code must be tested (Priority: P1)

A contributor, human or AI session, opens a pull request. The required check looks at the executable lines that change
adds or modifies and fails when fewer than 80% of them are run by the project's tests, naming each uncovered line.

**Independent Test**: change a measured module without a test; the check fails and lists the lines; add the test; it passes.

**Acceptance Scenarios**:

1. **Given** changed lines in a project that are 80% or more covered, **When** the check runs, **Then** it passes.
2. **Given** changed lines less than 80% covered, **When** it runs, **Then** it fails and lists each uncovered line by
   file and line number.
3. **Given** a line only the real-git integration tests run, **When** the check runs, **Then** it counts as covered.
4. **Given** a change of only comments, blank lines, deletions or a pure rename, **When** it runs, **Then** it passes,
   and comments never raise the share.
5. **Given** a changed module that is in no coverage report, or a report that is missing, **When** it runs, **Then** it
   fails: a missing measurement is never a pass.
6. **Given** changes in two projects, **When** it runs, **Then** each is judged separately and both must pass.

### User Story 2 - Coverage cannot silently decline (Priority: P1)

Each project records a floor for its whole coverage figure, starting at the measured level.

**Independent Test**: judge a report below a recorded floor; the check names the project, the floor and the figure.

**Acceptance Scenarios**:

1. **Given** a project below its floor, **When** the check runs, **Then** it fails with the project, floor and figure.
2. **Given** a figure two points or more above the floor, **When** it runs, **Then** it passes and says a raise is due.
3. **Given** a change that loosens a project's rule (a lower floor or bar, fewer measured files or reports, or a removed
   rule) with no recorded decision, **When** it runs, **Then** it fails; with one, it passes.
4. **Given** a project with no coverage rule or no recorded floor, **When** it runs, **Then** it fails.

### Edge Cases

- A two-line change with one uncovered line is 50%, and fails: the bar applies at every size.
- A push to `main` has no pull request: only the floors are judged.
- A changed source file that no project measures is reported, not judged.

## Requirements *(mandatory)*

- **FR-001**: The check MUST fail when, in any project, fewer than 80% of changed executable lines are covered, listing
  every uncovered line. Blank and comment lines MUST NOT count, for the changed lines or for the floor.
- **FR-002**: A line MUST count as covered when any of the project's gating tiers runs it: unit and contract tests, and
  the `pdlc` server's real-git integration tests. The operator-run live-forge tier MUST NOT count.
- **FR-003**: The check MUST fail when a project's figure is below its recorded floor, and report a raise as due at two
  points above it. A person raises it, at feature close-out.
- **FR-004**: Loosening a project's coverage rule MUST need a recorded, append-only decision in the same change.
- **FR-005**: A missing or unreadable report, a changed module absent from its reports, or a project without a rule MUST
  fail the check.
- **FR-006**: The check MUST be part of the existing required check, prove itself before CI trusts it, and run no test a
  second time.
- **FR-007**: The existing 70% per-module and per-project rule MUST be unchanged.
- **FR-008**: The documents MUST describe what is enforced. The constitution MUST state the policy for future projects
  too, and what the check does not enforce yet MUST be recorded.

## Success Criteria *(mandatory)*

- **SC-001**: Every pull request gets a verdict before it can merge, with no new required check.
- **SC-002**: The check adds less than one minute to a run.
- **SC-003**: Two runs on the same commit give the same verdict.
- **SC-004**: The failure text alone says which lines to test or which floor was breached.

## Assumptions

- The bars (80%, two points) are MCM's. The floors are BELAY's own measurements.
- Not adopted from MCM: the lower bar for wiring files (BELAY has no such files), informational tiers (BELAY has no
  tier that varies on identical code), a separate job, and a pull-request comment for passing figures. The existing
  failure digest already comments a failure's text.
