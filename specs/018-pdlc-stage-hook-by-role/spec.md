# Feature Specification: The `pdlc` Desktop route recognises a stage hook by its role

**Feature Branch**: `018-pdlc-stage-hook-by-role`

**Created**: 2026-11-30

**Status**: Draft

**Input**: User description: "The pdlc server's Claude Desktop spec route should recognise a target repository's stage
hook by its role (any `speckit.<extension>.spec-stage` at a route point), not only BELAY's command name
`speckit.belay.spec-stage`. Observed in MCM: MCM issue 1169 was filed and marked ready, and `start_spec` refused it with
`spec_hook_unsupported` for `speckit.mcm.spec-stage (after_specify)`. Root cause: the server's table of handled hooks
lists only `speckit.belay.spec-stage`, and the runbook's hand-off never states that the command name is part of the
contract."

## Background

Feature 016 lets an operator start a spec from Claude Desktop. Before it creates anything, the server reads the target
repository's Spec Kit hooks at the four route points (`before_specify`, `after_specify`, `before_clarify`,
`after_clarify`). It refuses the route if any mandatory hook there is one it cannot honour. BELAY's own stage hook,
`speckit.belay.spec-stage`, moves the source proposal to *spec in progress*. The server already does that itself when
it starts a spec, so it lists that hook as handled.

The runbook's hand-off tells a target repository to add "a mandatory `after_specify` hook" that records the stage. It
never says the hook must carry BELAY's name. MCM followed the hand-off and named its hook after itself, and the Desktop
route refused every MCM proposal. The hook's role is identical to BELAY's, and the server already performs that role.
Only the name differs.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A target repository with its own stage hook can start a spec from Claude Desktop (Priority: P1)

An operator in Claude Desktop marks a proposal in a target repository (MCM) ready and asks for a spec. That
repository's mandatory `after_specify` stage hook is named after its own Spec Kit extension (`speckit.mcm.spec-stage`).
The server recognises it as a stage hook, reports it as handled by the server, and starts the spec: it creates the
branch and the spec folder and moves the proposal to *spec in progress*, as it does for BELAY.

**Why this priority**: today spec writing in Claude Desktop does not work for MCM at all, and it will not work for any
future target repository that follows the runbook.

**Independent Test**: point the Spec Kit check at a repository whose `extensions.yml` declares
`speckit.mcm.spec-stage` as a mandatory `after_specify` hook. The check is ok, and it reports that hook as handled by
the server.

**Acceptance Scenarios**:

1. **Given** a target repository whose only mandatory specify or clarify hooks are `speckit.git.feature` and
   `speckit.mcm.spec-stage`, **When** the operator runs the Spec Kit check, **Then** it is ok and lists
   `speckit.mcm.spec-stage (after_specify)` as handled by the server.
2. **Given** the same repository and a ready proposal, **When** the operator starts a spec, **Then** the server does not
   refuse with `spec_hook_unsupported`.

---

### User Story 2 - Every hook the route cannot honour still blocks it (Priority: P1)

The route stays safe: widening the name match must not let through a mandatory hook whose role is something else.
Unknown mandatory specify or clarify hooks still refuse the route, and so do names that only resemble the stage-hook
shape.

**Why this priority**: a mandatory hook the route silently skips is a broken promise to the target repository.
Feature 016's refusal is the guard against that, so it must not weaken.

**Independent Test**: classify a repository's hooks with a mandatory `speckit.mcm.something-else`, and separately with
near-miss names (`speckit.spec-stage`, `speckit.mcm.spec-stage-extra`). Each is unsupported, and the route refuses.

**Acceptance Scenarios**:

1. **Given** a mandatory `after_specify` hook `speckit.mcm.something-else`, **When** the check runs, **Then** that hook
   is unsupported, the check is not ok, and the reason names it.
2. **Given** a mandatory hook named `speckit.spec-stage` or `speckit.mcm.spec-stage-extra`, **When** the check runs,
   **Then** it is unsupported.
3. **Given** BELAY's own `speckit.belay.spec-stage`, **When** the check runs, **Then** it is still handled by the server.

---

### User Story 3 - A target repository can learn the naming rule from the runbook (Priority: P2)

A maintainer adopting proposal intake in a new repository reads the runbook's hand-off and learns that the stage hook
must be named `speckit.<extension>.spec-stage`, where `<extension>` is that repository's own Spec Kit extension id. They
also learn that any other mandatory specify or clarify hook blocks the Desktop route.

**Why this priority**: without the rule written down, the next adopter repeats MCM's experience.

**Independent Test**: read the hand-off section and the `spec_hook_unsupported` row of the runbook. Both state the rule.

**Acceptance Scenarios**:

1. **Given** the runbook, **When** a maintainer reads the hand-off item asking for the stage hook, **Then** it names the
   required command shape and says what blocks the route.

### Edge Cases

- A stage-hook-shaped name at a route point other than `after_specify` gets the same handling as BELAY's name gets at
  that point today: handled by the server.
- A disabled hook, or an optional one, of any name is not run and does not block the route (unchanged).
- Hooks at points the Desktop route never reaches (`before_plan`, `after_plan`) are not reported (unchanged). MCM's
  `speckit.mcm.feature-dir` at `before_plan` is out of scope.
- An extension id with uppercase letters, dots or underscores is not a stage hook. Spec Kit extension ids are lowercase
  kebab.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The Spec Kit check MUST classify any route-point hook whose command is `speckit.<extension>.spec-stage` as
  handled by the server. `<extension>` is a single lowercase Spec Kit extension id: a letter or digit, then letters,
  digits or hyphens.
- **FR-002**: The handling of every other hook BELAY knows (`speckit.git.feature`, `speckit.git.commit`,
  `speckit.agent-context.update`) MUST be unchanged.
- **FR-003**: Any other enabled, mandatory hook at a route point MUST remain unsupported, and MUST make the check fail
  and `start_spec` refuse with `spec_hook_unsupported`, naming the hook. This covers near-miss names.
- **FR-004**: The feature-016 contract's hook table, and any research or ADR text that restates it, MUST describe the
  stage hook by its command shape, not by BELAY's name alone.
- **FR-005**: The `pdlc` runbook's hand-off section and its `spec_hook_unsupported` row MUST state the naming rule, and
  MUST state that any other mandatory specify or clarify hook blocks the route.
- **FR-006**: Any `openwiki/` page whose cited resource changes MUST be refreshed in the same change.

### Key Entities

- **Route-point hook**: a hook declared in a target repository's `.specify/extensions.yml` at one of the four Desktop
  route points. It has a command name, an enabled flag and an optional flag. The server gives it one handling:
  `server`, `not_run` or `unsupported`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a repository shaped like MCM, the Spec Kit check is ok and reports its stage hook as handled by the
  server. Verified by a new automated test.
- **SC-002**: Every existing `pdlc` test passes unchanged, and each of the 3 named near-miss and unknown hooks is still
  refused in an automated test.
- **SC-003**: After the merged server is restarted in Claude Desktop, the check against MCM reports
  `speckit.mcm.spec-stage (after_specify)` as handled by the server, and starting a spec for MCM issue 1169 creates its
  branch and spec folder. This is an operator observation after merge, not a merge gate.
- **SC-004**: A maintainer reading only the runbook's hand-off can name the required stage-hook command shape.

## Assumptions

- The match is by command name only. It does not check that `<extension>` equals the hook's `extension:` field, because
  the server's hook reader does not read that field, and the name already carries the extension id by Spec Kit
  convention.
- The server's own stage change on `start_spec` is the full equivalent of any target repository's after-specify stage
  hook. Any target hook that does more than record the stage must take a different name, and it then blocks the route,
  which is the safe outcome.
- MCM's repository, the `before_plan` and `after_plan` hooks, and the supported Spec Kit version range are out of scope.
