# Feature Specification: The proposal stage change and test-count comment as importable libraries

**Feature Branch**: `021-backlog-stage-library`

**Created**: 2026-11-30

**Status**: Draft

**Input**: User description: "Backlog item #119: Move backlog.mjs stage and record-tests logic into importable scripts/lib modules"

## Background

A repository adopting proposal intake needs BELAY's two backlog verbs: `stage` (move a proposal to spec in progress or
in engineering, comment first) and `record-tests` (comment the test count on the proposal a spec came from). Both live
as methods inside `scripts/backlog.mjs`, tied to its connection, credentials and output. MCM has its own backlog tool
with its own credential and redaction rules, so it ported both by hand (backlog item #116, item 7), and every later
change must be ported again.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An adopter imports the stage change instead of porting it (Priority: P1)

A maintainer of an adopting repository copies one library file and calls it from their own backlog tool, passing their
own forge access. It makes the same decisions and writes as BELAY's `stage`: refusals, the idempotent no-op, the
comment before the label swap, the comment text.

**Independent Test**: call the library with a fake forge and check each decision and the order of writes.

**Acceptance Scenarios**:

1. **Given** an open proposal at ready, **When** the library moves it to spec in progress, **Then** it posts the
   comment with its trailer, then removes the old stage label and adds the new one, and reports "moved".
2. **Given** the proposal already at that stage on that branch, **When** it runs, **Then** it writes nothing and
   reports "already".
3. **Given** an issue that is not an open proposal, is bot-managed, or a move the stage table forbids, **When** it
   runs, **Then** it refuses with a reason and writes nothing.

### User Story 2 - An adopter imports the test-count comment (Priority: P2)

The library takes the counts the adopter's own counter produced and the spec text, and decides whether and where to
comment, with BELAY's wording.

**Acceptance Scenarios**:

1. **Given** a spec naming one open proposal, **When** it runs at baseline or close-out, **Then** it posts BELAY's
   comment text and reports the proposal number.
2. **Given** no marker, two markers, or an issue that is not an open proposal, **When** it runs, **Then** it posts
   nothing and reports why.

### User Story 3 - BELAY's own commands do not change (Priority: P1)

`backlog.mjs stage` and `record-tests` keep their arguments, output, exit codes and writes.

**Acceptance Scenarios**:

1. **Given** the existing `stage` and `record-tests` tests, **When** they run unchanged, **Then** they pass.

### Edge Cases

- A forge failure inside the library propagates unchanged, so the CLI keeps its exit codes 3, 4 and 5.
- The libraries never read credentials, environment or files, and never print.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A library MUST perform the stage change given a forge port, with the decisions and write order of
  today's `stage`.
- **FR-002**: A library MUST decide and post the test-count comment given the counts and the spec text, with today's
  wording; counting stays with the caller.
- **FR-003**: `backlog.mjs` MUST keep argument parsing, credentials, the origin-repository write guard, counting and
  output, and MUST no longer contain the stage or test-comment logic itself.
- **FR-004**: The hand-off guide MUST list the new files among those an adopter copies.

## Success Criteria *(mandatory)*

- **SC-001**: Every existing `stage` and `record-tests` test passes unchanged.
- **SC-002**: Each library is tested with a fake forge and needs no credentials or network.
- **SC-003**: An adopter needs only the library files (and the stage-trailer and marker libraries they already copy)
  to reuse both verbs.

## Assumptions

- The forge port is six small functions, so it fits any client (BELAY's, MCM's, a test double).
- Not a proposal's feature, so no stage is recorded and no proposal closes on merge; backlog item #119 is closed by
  hand once verified.
