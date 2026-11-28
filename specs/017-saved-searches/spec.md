# Feature Specification: Saved searches

**Feature Branch**: `017-saved-searches`

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "Proposal #88: Proposal: Saved searches

### Proposed feature name

Saved searches

### Problem

Users who run the same filtered search again and again (for example "unwatched sci-fi under 120 minutes") have to rebuild the filters each time. It is slow, and people give up on filtering. (Dummy data for testing.)

### Proposed value

Users can reuse a frequent search in one step. That should mean less repeat effort and more use of the filters. (Dummy data for testing.)

### Personas involved

- Casual collector: browses a few times a week
- Power user: manages a large library and filters heavily
- Household member: shares a library with others

### Goals and success definition

**Goals**
- Let a user save a set of search filters under a name
- Let a user rerun a saved search in one action

**Success criteria / done when**
- [ ] A user can save the current filters with a name of their choice
- [ ] A saved search appears in a list and returns the same results when run
- [ ] A user can rename and delete their own saved searches
- [ ] A user with no saved searches sees an empty state that explains the feature

### Rough scope

**Functional**
- Save, list, run, rename and delete saved searches
- Saved searches belong to one user

**Non-functional**
- Running a saved search feels as fast as running a normal search
- Saved searches survive sign-out and sign-in

### Open questions

- Should saved searches be shareable between household members?
- Is there a limit on how many a user can keep?

### Out of scope

- Notifications when new items match a saved search
- Sharing saved searches outside the household

### Priority

p3"

## Clarifications

### Session 2026-11-28

- Q: Should there be a limit on how many saved searches one user can keep? → A: Yes, 25 per user. A user at the limit must delete one before saving another.
- Q: Can saved searches be shared between household members in v1? → A: No. Saved searches are private to one user in v1; sharing is a later feature.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Save and rerun a search (Priority: P1)

A user who has set up a set of filters can save them under a name and rerun them in one action later, instead of rebuilding the filters each time.

**Why this priority**: This is the whole point of the feature. Without it there is no value to deliver.

**Independent Test**: Apply filters, save them with a name, leave the screen, run the saved search, and confirm the results match.

**Acceptance Scenarios**:

1. **Given** a user has applied filters, **When** they save them with a name, **Then** the saved search appears in their list.
2. **Given** a saved search exists, **When** the user runs it, **Then** the results match what the same filters return today.
3. **Given** a user already has 25 saved searches, **When** they try to save another, **Then** they are told the limit is reached and must delete one first.

---

### User Story 2 - Manage saved searches (Priority: P2)

A user can rename and delete their own saved searches so the list stays tidy.

**Why this priority**: Without management the list grows stale, but the feature is still usable without it.

**Independent Test**: Rename a saved search and confirm the list shows the new name; delete one and confirm it is gone.

**Acceptance Scenarios**:

1. **Given** a saved search, **When** the user renames it, **Then** the list shows the new name.
2. **Given** a saved search, **When** the user deletes it, **Then** it no longer appears in the list.

---

### User Story 3 - First-time experience (Priority: P3)

A user with no saved searches sees a short explanation of the feature and how to create one.

**Why this priority**: It helps people discover the feature but does not change what it does.

**Independent Test**: Open the saved searches list with a new account and confirm the explanation is shown.

**Acceptance Scenarios**:

1. **Given** a user has no saved searches, **When** they open the list, **Then** they see an empty state that explains saved searches.

---

### Edge Cases

- What happens when a user saves a search with a name that already exists?
- What happens when a user tries to save a search with an empty name?
- What happens when a saved search is run after items it used to match have been removed?
- What happens to saved searches when the user signs out and signs back in?
- What happens when a user at the 25-search limit tries to save another?

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Users MUST be able to save the current filters under a name.
- **FR-002**: Users MUST be able to see a list of their saved searches.
- **FR-003**: Users MUST be able to run a saved search in one action and get the same results as applying those filters by hand.
- **FR-004**: Users MUST be able to rename and delete their own saved searches.
- **FR-005**: Each saved search MUST belong to one user and MUST NOT be visible to other users, including other household members.
- **FR-006**: Saved searches MUST persist across sign-out and sign-in.
- **FR-007**: The system MUST show an explanatory empty state when a user has no saved searches.
- **FR-008**: The system MUST limit each user to 25 saved searches and MUST tell a user at the limit to delete one before saving another.
- **FR-009**: The system MUST NOT offer sharing of saved searches between household members in v1.

### Key Entities *(include if feature involves data)*

- **Saved search**: A user-chosen name plus the set of filters it captures.
- **User**: Owns zero to 25 saved searches.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A user can save a search in under 30 seconds.
- **SC-002**: Running a saved search takes no more than one tap or click.
- **SC-003**: 100% of saved searches are still present after sign-out and sign-in.
- **SC-004**: Running a saved search feels as fast as running a normal search.

## Assumptions

- Saved searches are private to one user in v1.
- The filters that exist today are the ones a saved search can capture.
- Notifications and sharing outside the household are out of scope, as the proposal says.
