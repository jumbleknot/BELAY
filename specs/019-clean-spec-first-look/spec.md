# Feature Specification: A clean spec from the first look

**Feature Branch**: `019-clean-spec-first-look`

**Created**: 2026-11-30

**Status**: Draft

**Input**: User description: "Proposal #114: Proposal: A clean spec from the first look"

## Background

When an author starts a spec from Claude Desktop, the server creates the spec file from the repository's spec
template. It fills in only the branch, the date and the template's "user description" slot, which receives the whole
proposal: its number and title, then its full body. The assistant then opens the spec in the right-hand pane at once.
The author therefore first sees the empty template, with the proposal's own headings ("Problem", "Proposed value",
"Goals…") rendered as if they were spec sections, followed by the template's placeholders. This was observed on MCM
item 1169, and the spec looked broken until the first draft replaced it.

The proposal's body also stays on the Input line after the draft is written, so a finished spec still contains the
proposal's headings above its own first section. The VS Code route does the same, because a proposal is picked up by
starting the specify step with the number, the title and the body.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The pane shows no spec until there is one (Priority: P1)

An author starts a spec from a ready proposal in Claude Desktop. The pane moves to the spec's tab, which says the spec
is being drafted in the chat. It shows no template text. As soon as the assistant writes the first draft, the tab shows
that draft, as it does today.

**Why this priority**: this is the confusing moment the author reported. Reading a half-made document as if it were
the spec misleads them about what the assistant has written.

**Independent Test**: start a spec and open the pane before any draft is written. The spec tab carries the
"being drafted" notice and no template text. Write a draft, and the tab shows the draft.

**Acceptance Scenarios**:

1. **Given** a spec just started from Claude Desktop, **When** the pane shows it, **Then** the spec tab says it is being
   drafted in the chat, and none of the template's text is visible or editable there.
2. **Given** that spec, **When** the assistant writes the first draft, **Then** the pane shows the draft, editable as
   today.
3. **Given** a spec whose file still holds the unfilled template, **When** the assistant reads it (not the pane),
   **Then** it receives the file as it is, so it can fill it in.
4. **Given** a spec started before this feature, **When** the pane shows it, **Then** it shows the file as today.

---

### User Story 2 - The Input line names the proposal without copying it (Priority: P1)

A spec started from a proposal, by either route, has an Input line naming only the proposal's number and title. The
proposal's text stays on the proposal, and the session that writes the spec still has all of it to work from.

**Why this priority**: without it, every finished spec carries a second, stale copy of the proposal that reads as part
of the spec.

**Independent Test**: start a spec from a proposal on each route. The Input line is `Proposal #<n>: <title>` and
nothing more. The stage changes that read the number still happen.

**Acceptance Scenarios**:

1. **Given** a ready proposal, **When** its spec is started from Claude Desktop, **Then** the spec's Input line reads
   `Proposal #<n>: <title>`, with no proposal body anywhere in the spec file.
2. **Given** that start, **When** the assistant begins writing, **Then** the start's result gives it the proposal's
   full text.
3. **Given** a proposal picked up in VS Code with the usual number, title and body, **When** the specify step writes
   the spec, **Then** the Input line reads `Proposal #<n>: <title>`, and the body is used as the feature description.
4. **Given** either route, **When** the spec is started and later planned and merged, **Then** each stage change and
   the close on merge still find the proposal's number on the Input line.

### Edge Cases

- A proposal whose body is empty gives the same Input line.
- A title containing a quotation mark, a colon or Markdown characters is copied as it is.
- A spec description that does not start with `Proposal #<n>:` keeps today's Input line, the full description.
- A draft whose first write happens to be byte-identical to the unfilled template still shows the notice. That is
  harmless: nothing has been written that the template did not already say.
- An author who types into the pane before the first draft cannot: there is nothing to type into yet.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The pane MUST show a "being drafted in the chat" notice in place of a spec file's content while that file
  is still exactly what the start wrote, and MUST NOT offer that content for editing.
- **FR-002**: The pane MUST show the file as today once it differs from what the start wrote.
- **FR-003**: Reading a spec for the assistant MUST return the files as they are, whether or not they are still the
  unfilled template.
- **FR-004**: A spec started before this feature MUST show as today.
- **FR-005**: A spec started from Claude Desktop MUST have the Input line `Proposal #<n>: <title>`, with no proposal
  body in the file.
- **FR-006**: The start of a spec from Claude Desktop MUST return the proposal's full text to the assistant.
- **FR-007**: The specify step used in VS Code MUST, when its description starts with `Proposal #<n>: <title>`, write
  that first line alone as the Input line and use the rest as the feature description. Any other description is
  written as today.
- **FR-008**: The proposal pick-up instructions (the backlog skill, the backlog and `pdlc` runbooks, the feature-016
  contract) MUST describe the new Input line.
- **FR-009**: The stage changes and the close on merge MUST keep finding the proposal number on the new Input line.

### Key Entities

- **Spec start record**: what the server keeps about a started spec. It gains a fingerprint of the file as first
  written, so the pane can tell an unfilled template from a draft.
- **Input line**: the spec's line naming where the feature came from. For a proposal it is `Proposal #<n>: <title>`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In 100% of new specs started from Claude Desktop, the pane shows no template text before the first draft.
  Verified by automated tests.
- **SC-002**: In 100% of new specs started from a proposal, on either route, the Input line is a single line naming
  only the proposal. Verified by tests for Claude Desktop, and by the specify instructions for VS Code.
- **SC-003**: Every existing test of the stage changes and the close on merge passes unchanged.
- **SC-004**: An author starting a spec in Claude Desktop sees either "being drafted" or a real draft, never a template.
  Checked by the operator after the server is reinstalled.

## Assumptions

- The pane's "being drafted" notice is plain text. The proposal tab beside it still shows the proposal.
- The VS Code route is an instruction to the specify step, enforced by review rather than code, as every Spec Kit
  prompt is. It is a registered local edit, so a Spec Kit upgrade cannot silently drop it.
- Other repositories that copied the pick-up convention (MCM) adopt the new Input line through the runbook. Their
  Desktop route gets it from the server at once, since the server writes that line.
- Specs that already exist are not rewritten.
