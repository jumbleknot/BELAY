# Feature Specification: Adopter follow-ups from MCM on pdlc 0.2.10

**Feature Branch**: `023-adopter-followups`

**Created**: 2026-11-30

**Status**: Draft

**Input**: User description: "Backlog item #124: MCM on pdlc 0.2.10: one rule that differs (unmarked merge title), the partial-marker name, and declaring the numbering patch"

## Background

MCM checked BELAY's 0.2.9/0.2.10 hand-off against its own code (backlog item #124). Four findings need BELAY changes:

1. BELAY closes a proposal on a merge whose pull request title has no marker. MCM keeps the proposal open. A forgotten
   marker on an early pull request of a multi-PR feature then closes the proposal too soon. The maintainer decided
   (2026-11-30) that BELAY adopts MCM's rule, with a guard that makes the marker deliberate when the pull request opens.
   The hand-off guide wrongly called "no marker closes" MCM's convention.
2. The pdlc server never reads the partly-merged marker (`pdlc-partial`); each repository may keep its own name. The
   guide says so.
3. A repository that patched Spec Kit's branch script so that it numbers specs correctly has no way to say so. The
   setup check warns `numbered_branches_unscoped` on every run.
4. The shared stage library cannot finish a stage move that stopped after its comment was posted: a re-run posts a
   second comment, or is refused. An adopter must copy the library byte for byte, so it cannot patch this itself.
   MCM also asks for an optional line of detail in the test-count comment.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A merge without a marker never closes a proposal (Priority: P1)

A maintainer merges one pull request of a feature that comes from a proposal and forgets the title marker. The
proposal stays open at its stage, with one comment saying the title had neither marker.

**Independent Test**: run the close on merge with an unmarked title.

**Acceptance Scenarios**:

1. **Given** a merge whose pull request title has no marker, **When** the close runs, **Then** it posts one "partly
   merged" comment saying neither marker was present, changes no label and does not close; a re-run posts nothing.
2. **Given** `[Full Feature]` or `[Partial Feature]`, **When** the close runs, **Then** it behaves as before.

### User Story 2 - Opening a pull request for a proposal's feature needs a marker (Priority: P1)

A maintainer opens a pull request from a branch whose spec comes from a proposal. Without a marker, the open is
refused, saying which marker to use. A branch whose spec does not come from a proposal opens as before.

**Acceptance Scenarios**:

1. **Given** a branch whose spec names one proposal, **When** a pull request opens with no title marker, **Then** it
   is refused before any forge write, naming the proposal and both markers.
2. **Given** the same branch and a marked title, **When** it opens, **Then** the pull request is created.
3. **Given** a branch with no spec, or a spec not from a proposal, **When** it opens without a marker, **Then** the
   pull request is created.

### User Story 3 - A stage move that stopped part-way can be finished (Priority: P1)

A stage move posted its comment and then failed. Running it again finishes it, without a second comment.

**Acceptance Scenarios**:

1. **Given** the latest stage trailer names the target stage, branch and spec, and the old stage label is still
   there, **When** the move runs again, **Then** it swaps the labels and posts no comment.
2. **Given** the same trailer and no stage label at all, **When** the move runs again, **Then** it adds the target
   label and posts no comment.
3. **Given** the target label and a matching trailer, **When** it runs, **Then** it writes nothing, as before.

### User Story 4 - A repository can declare its numbering patch (Priority: P2)

A maintainer whose repository patched Spec Kit's branch script declares it in Spec Kit's git configuration. The setup
check then expects no numbering warning.

**Acceptance Scenarios**:

1. **Given** misnumbering branch names and the declaration, **When** the setup check runs, **Then** it does not warn
   `numbered_branches_unscoped`.
2. **Given** the declaration set to false, or absent, **When** it runs, **Then** it warns as before.

### User Story 5 - The test-count comment can carry the adopter's detail (Priority: P3)

An adopter passes a line of detail (for example the count per test kind). The comment ends with it.

**Acceptance Scenarios**:

1. **Given** a detail, **When** the count comment is written, **Then** it ends with that detail as its own paragraph.
2. **Given** no detail, **When** it is written, **Then** the text is unchanged.

### Edge Cases

- A stage trailer for the target stage on a **different** branch is not a resumable move: the normal rules apply.
- A pull request branch that matches two spec folders is not guarded: the close on merge writes nothing for it either.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A merge whose title has no marker MUST leave the proposal open with one "partly merged" comment saying
  neither marker was present, idempotent per merge commit.
- **FR-002**: Opening a pull request from a branch whose spec names exactly one proposal MUST require a title marker,
  and MUST refuse before any forge write otherwise.
- **FR-003**: A stage move whose latest trailer already names the target stage, branch and spec MUST complete only the
  missing label changes and MUST NOT post another comment.
- **FR-004**: The setup check MUST NOT warn `numbered_branches_unscoped` when the repository declares its numbering
  patch in `.specify/extensions/git/git-config.yml`.
- **FR-005**: The test-count comment MUST accept an optional detail and MUST be unchanged without one.
- **FR-006**: The hand-off guide MUST state BELAY's unmarked-merge rule as its own, say no pdlc tool reads the
  partly-merged marker, and document the numbering declaration.

## Success Criteria *(mandatory)*

- **SC-001**: Every acceptance scenario above is covered by a test that failed before the change.
- **SC-002**: No document still says a merge without a marker closes a proposal.

## Assumptions

- Only the marker at the end of the title counts, ignoring case and trailing spaces (feature 020, unchanged).
- The guard reads the spec from the working tree the pull request is opened from.
- An adopter's copy of the changed libraries goes out of step until it copies them again; `check_setup` reports this.
- Not a proposal's feature: backlog item #124 is closed by hand once verified.
