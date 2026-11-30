# Feature Specification: The setup check verifies an adopter's copied contract files

**Feature Branch**: `022-contract-file-checksums`

**Created**: 2026-11-30

**Status**: Draft

**Input**: User description: "Backlog item #118: check_setup verifies an adopter's copied proposal-contract files against a checksum manifest"

## Background

An adopting repository copies BELAY's proposal-contract libraries and their fixtures byte for byte. The setup check
compares only the proposal form and the label names, so a copy that has fallen behind BELAY is found only when
something breaks. MCM keeps its copies in step with a local test against its own copies, which cannot notice a change in
BELAY (backlog item #116, item 6).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The setup check names copies that are missing or out of step (Priority: P1)

A maintainer runs the setup check from Claude Desktop for an adopting repository. It reports, file by file, which
contract copies are missing or differ from BELAY's, as a warning that does not change whether the repository can take
proposals, and says how to fix it.

**Independent Test**: run the setup check against a repository with matching, changed and missing copies.

**Acceptance Scenarios**:

1. **Given** every listed copy matches, **When** the check runs, **Then** it reports them all in step and no warning.
2. **Given** one copy differs and one is missing, **When** the check runs, **Then** it names each, with a warning
   saying to copy BELAY's current file; `ok` is unchanged.
3. **Given** a copy that differs only in line endings (CRLF), **When** the check runs, **Then** it is in step.

### User Story 2 - BELAY cannot change a contract file without updating the list (Priority: P1)

A BELAY maintainer changes one of the contract libraries. BELAY's own tests fail until the list of fingerprints is
regenerated, so the setup check never compares adopters against a stale master.

**Acceptance Scenarios**:

1. **Given** a contract file changed and the list not regenerated, **When** the server's tests run, **Then** they fail,
   naming the file and the command that regenerates the list.
2. **Given** a contract file changed, **When** the server's tests run, **Then** they run again rather than reusing a
   cached pass.

### Edge Cases

- A copy that cannot be read for another reason (refused) is reported as unchecked, never as in step.
- BELAY itself, checked as a target, is always in step: its files are the masters.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A list shipped with the server MUST name each contract file's path in the target repository and its
  fingerprint, with line endings normalised.
- **FR-002**: The setup check MUST report each listed file as in step, missing, out of step or unchecked, and MUST add
  a warning naming the files that are not in step, without changing `ok`.
- **FR-003**: BELAY's tests MUST fail when a listed file's fingerprint no longer matches the list, and MUST re-run when
  a listed file changes.
- **FR-004**: The hand-off guide MUST say the setup check verifies the copies and how to fix a mismatch.

## Success Criteria *(mandatory)*

- **SC-001**: Each scenario in User Story 1 produces its report.
- **SC-002**: Changing a contract library without regenerating the list fails BELAY's tests in 100% of runs, cached
  or not.

## Assumptions

- The listed files sit at the same paths in the target as in BELAY; a target that put them elsewhere sees them as
  missing, which is the honest report.
- A published package is out of scope (a structural decision needing an ADR).
- Not a proposal's feature: backlog item #118 is closed by hand once verified.
