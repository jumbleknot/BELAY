# Feature Specification: Central session usage tracking

**Feature Branch**: `017-central-usage-tracking`

**Created**: 2026-11-29

**Status**: Draft

**Input**: User description: "Proposal #87: Proposal: Central session usage tracking

The Claude Code usage tracker exists only inside MCM. In BELAY there is no way to measure per-session token
consumption, so agentic engineering approaches tried there cannot be compared on efficiency. Giving BELAY, or any
later repository, the same ability today would mean copying the tracker's code and maintaining each copy separately.
Every repository can measure what each Claude Code session costs in tokens, from one tracker that lives in BELAY.
Success: all four existing capabilities work in MCM and BELAY; MCM's history is kept with the same totals; one
question can span repositories (default: the queried repository only); MCM holds no copy of the source; adoption is
one install step in a repository's dev container; updates arrive automatically where possible; behaviour and timing
match the current MCM tool. Out of scope: new reports, changes to what is measured, any link to the learnings
ledger (spec 013), and repositories where Claude Code sessions are not run. Priority p2." (full text in item #87)

## Clarifications

### Session 2026-11-29

- Q: Are the spec's four assumptions right (the existing store stays and is shared; pre-move sessions are MCM's;
  "automatically" means the next dev-container rebuild; MCM's half is a follow-up change in MCM)? → A: Yes, all four.
- Q: How far does this feature go? → A: Spec and plan only. The plan names the way the tracker is published from
  BELAY as an open structural decision for the maintainer (ADR), and nothing is implemented here.

## Context

MCM's tracker (MCM feature 105, `docs/runbooks/dev-usage.md` in MCM) does four things today:

1. **Reads local usage**: it captures each Claude Code session's counts (tokens by type, turns, tool names and
   result sizes) from the session in the dev container.
2. **Answers local usage questions**: "how much has this session used?", answered from local state, even offline.
3. **Sends usage to the server**: it ships counts to a shared usage store, on a schedule and at session end. When
   the store is unreachable it keeps the batch locally and tries again later. It never fails or interrupts a session.
4. **Answers questions about historical usage**: sessions, trends, features and comparisons, from the store.

It ships counts only: never prompt or tool text, file contents, paths or command arguments.

This feature moves that tracker, unchanged in what it measures and how it behaves, to a single home in BELAY.
Repositories adopt it from there, and each session is attributed to its repository.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Measure a BELAY session (Priority: P1)

The maintainer runs a Claude Code session in BELAY and asks what it has cost in tokens. They get the same answer
MCM gives for its own sessions today. They can later find the session in the usage history, alongside the others.

**Why this priority**: BELAY has no usage measurement at all today, and this is the gap the proposal exists to
close. Without it, approaches tried in BELAY cannot be compared on efficiency.

**Independent Test**: In a BELAY dev container with the tracker installed, run a session, ask "how much has this
session used?", and then ask for recent sessions in BELAY. Both answers include that session.

**Acceptance Scenarios**:

1. **Given** a BELAY dev container with the tracker adopted, **When** the maintainer asks how much the current
   session has used, **Then** the answer gives that session's token counts by type, as MCM's tracker does.
2. **Given** a finished BELAY session and a reachable store, **When** the maintainer asks for recent BELAY
   sessions, **Then** that session is listed and attributed to BELAY.
3. **Given** the store is unreachable, **When** a BELAY session runs, **Then** the session is never interrupted,
   the current-session question is still answered, and the counts are sent once the store is reachable again.

---

### User Story 2 - MCM keeps everything it has, with no copy of the code (Priority: P1)

MCM stops holding its own copy of the tracker and uses the shared one from BELAY. Every capability it has today
keeps working, and every session it recorded before the move is still there with the same totals.

**Why this priority**: The move must not cost MCM anything. Losing history or a capability would make the shared
tracker a regression for the one repository that already depends on it.

**Independent Test**: Record MCM's per-session totals before the move. After the move, check that MCM contains no
tracker source, that the four capabilities work in an MCM session, and that every recorded session has the same
totals.

**Acceptance Scenarios**:

1. **Given** MCM's recorded sessions and their totals before the move, **When** the move is complete, **Then**
   every one of those sessions is present, with identical totals.
2. **Given** MCM after the move, **When** its source is searched for the tracker, **Then** none is found, and the
   tracker comes from BELAY.
3. **Given** an MCM session after the move, **When** each of the four capabilities is used, **Then** each one
   gives the same kind of answer, on the same schedule, as before the move.

---

### User Story 3 - Compare usage across repositories (Priority: P2)

The maintainer asks one usage question that covers sessions from both MCM and BELAY, to compare two approaches
across repositories. By default, a question asked in a repository covers only that repository's sessions.

**Why this priority**: Cross-repository comparison is the new value the move enables. It depends on Stories 1 and
2, since both repositories must be recording first.

**Independent Test**: With sessions recorded from both repositories, ask a history question in BELAY with no
repository named. Then ask the same question naming both repositories, and check that every row names its
repository.

**Acceptance Scenarios**:

1. **Given** sessions recorded from MCM and BELAY, **When** a history question is asked in BELAY without naming a
   repository, **Then** only BELAY's sessions are returned.
2. **Given** the same sessions, **When** the question asks for both repositories, **Then** sessions from both are
   returned, each attributed to its repository.
3. **Given** MCM's sessions recorded before the move, **When** they are returned, **Then** they are attributed to
   MCM.

---

### User Story 4 - Adopt and update with no per-repository work (Priority: P2)

The maintainer adds the tracker to a repository with one install step in its dev container, copying no tracker
code. When the tracker changes in BELAY, repositories pick up the change without anyone editing them.

**Why this priority**: This is what keeps the "one copy" promise as more repositories adopt the tracker. MCM and
BELAY are the first two.

**Independent Test**: Add the install step to a repository's dev container and rebuild it: the tracker works with
no other change. Then release a change to the tracker in BELAY and rebuild a consuming repository's container,
editing nothing in that repository. The change is present.

**Acceptance Scenarios**:

1. **Given** a repository where Claude Code sessions run, **When** the single install step is added to its dev
   container and the container is rebuilt, **Then** the tracker works there and no tracker code is in the
   repository.
2. **Given** a change to the tracker released from BELAY, **When** a consuming repository's dev container is next
   rebuilt, **Then** it uses the changed tracker, with no edit to that repository.

---

### Edge Cases

- What happens when a session runs before the repository's adoption is configured? Capture does nothing, as with
  MCM's "not configured" state today, and nothing fails.
- What happens when one dev container hosts sessions in several repositories, or in worktrees of them? Each session
  is attributed to the repository it worked in.
- What happens to counts still held locally in MCM's container when the move happens? They are sent and kept, not
  lost.
- What happens when a consuming repository cannot fetch an update? It keeps working with the version it has.
- What happens when the store holds sessions from a repository that is no longer adopted? They stay in history and
  remain attributed to it.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: BELAY MUST hold the only copy of the tracker's source.
- **FR-002**: The tracker MUST provide the four capabilities MCM has today: reading local usage, answering
  local usage questions, sending usage to the server, and answering questions about historical usage.
- **FR-003**: The tracker MUST measure the same things MCM's tracker measures today, and nothing more.
- **FR-004**: The tracker MUST ship counts only, under the same privacy rules as MCM's tracker today: never prompt
  or tool text, file contents, paths or command arguments.
- **FR-005**: Every recorded session MUST be attributed to the repository it came from.
- **FR-006**: Every MCM session recorded before the move MUST remain in history, with unchanged totals, attributed
  to MCM.
- **FR-007**: A history question MUST cover only the repository it is asked in, unless it names other
  repositories, in which case it MUST cover those, attributing each session to its repository.
- **FR-008**: MCM MUST contain no tracker source after the move.
- **FR-009**: A repository MUST adopt the tracker with a single install step in its dev container, and with no
  tracker code copied in. MCM and BELAY MUST both be set up this way.
- **FR-010**: A change to the tracker released from BELAY MUST reach consuming repositories without any edit to
  them, wherever that is possible. Where it is not possible, what the repository must do MUST be documented in
  BELAY.
- **FR-011**: Capture, sending and answers from history MUST keep the behaviour and timing of MCM's tracker today,
  including never failing or interrupting a session, and keeping unsent counts locally while the store is
  unreachable.
- **FR-012**: The tracker MUST stay separate from the learnings ledger's measurement log (spec 013).

### Key Entities

- **Session record**: one Claude Code session's counts (tokens by type, turns, tools, timing), now also carrying
  the repository it came from.
- **Repository**: a consuming repository (MCM, BELAY, later ones), identified so that sessions can be attributed to
  and filtered by it.
- **Usage store**: the shared history that every consuming repository sends to, and that history questions read.
- **Tracker release**: a version of the tracker published from BELAY, which consuming repositories install.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: After a Claude Code session in BELAY, that session's token consumption can be asked about and
  answered from within BELAY.
- **SC-002**: In both MCM and BELAY, all four capabilities work (4 of 4 in each repository).
- **SC-003**: 100% of MCM sessions recorded before the move are present afterwards, each with the same totals.
- **SC-004**: A single question returns sessions from both MCM and BELAY, each attributed to its repository. The
  same question with no repository named returns only the asking repository's sessions.
- **SC-005**: MCM contains 0 copies of the tracker source; BELAY holds the only one.
- **SC-006**: Adopting the tracker takes exactly 1 install step in a repository's dev container, with 0 tracker
  files copied in, for both MCM and BELAY.
- **SC-007**: A tracker change released from BELAY reaches MCM and BELAY with 0 edits to either repository, or,
  where that is not possible, the step needed is documented.
- **SC-008**: Capture intervals, the shipping schedule and history answers match MCM's tracker today, and no session
  is ever failed or interrupted by the tracker.

## Assumptions

- The existing usage store and its access model stay as they are, and are shared by every consuming repository; the
  move changes where the tracker's code lives, not where history is kept.
- Sessions recorded before the move carry no repository; all of them came from MCM, so they are attributed to MCM.
- "Automatically where possible" means a consuming repository picks up the newest released tracker when its dev
  container is next rebuilt, with no edit to the repository.
- MCM's part of the move (removing its copy, adding the install step) is done in MCM, as a change there that
  follows this feature.
- Consuming repositories are those where Claude Code sessions are run; ci-smoke is not one of them.
- MCM's usage skill, which answers questions in a session, is part of the tracker and moves with it.
