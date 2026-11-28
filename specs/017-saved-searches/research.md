# Research: Saved searches

No item in the Technical Context was left as NEEDS CLARIFICATION. Each decision below was made here and is recorded
with its alternatives.

## R1. Scope: domain package only

- **Decision**: build the saved-search rules as `packages/saved-searches/`, with no service, no UI and no storage.
- **Rationale**: the operator decided this on 2026-11-28 for feature 016's acceptance run. BELAY has no Rust or Expo
  toolchain, and adding one needs the maintainer's approval and an ADR.
- **Alternatives considered**: the full constitution stack (Rust/Axum service, Expo screens, Keycloak), which waits on
  a toolchain decision; a plan with no code, which creates 0 tests and leaves 016 §4's count unchecked.

## R2. Pure functions over a plain collection

- **Decision**: every operation takes a collection `{ ownerId, searches }` and returns a new one. Nothing changes its
  input, and nothing does I/O.
- **Rationale**: a future service can store the collection in any store with no adapter. "Persist across sign-out"
  (FR-006) becomes a JSON round-trip that unit tests can check.
- **Alternatives considered**: a class with internal state, which is harder to persist and needs a repository
  interface now; a store adapter port, which is speculative with no store chosen.

## R3. Name rules

- **Decision**: a name is trimmed. An empty name is refused `name_required`. Names compare case-insensitively after
  trimming, and a duplicate is refused `name_taken`. Renaming a search to its own name, with different case, is
  allowed.
- **Rationale**: these answer spec.md's edge cases about an empty name and an existing name. The proposal says nothing
  more, so the narrowest rule that avoids look-alike entries was chosen.
- **Alternatives considered**: auto-suffixing duplicates ("Sci-fi (2)"), which is a UI choice and silently changes
  what the user typed; case-sensitive uniqueness, which allows "Sci-fi" and "sci-fi" side by side.

## R4. The 25-search limit

- **Decision**: `SAVED_SEARCH_LIMIT = 25`. Saving a 26th is refused `limit_reached`, and the error says to delete one
  first (FR-008, clarification of 2026-11-28).
- **Alternatives considered**: evicting the oldest search, which the clarification rules out.

## R5. Ownership

- **Decision**: each operation takes the caller's `requesterId`. Any operation where it differs from the collection's
  `ownerId` is refused `not_owner` (FR-005, FR-009).
- **Rationale**: the package cannot authenticate. The check is a defence in depth after the service's own
  authorisation.

## R6. Running a saved search

- **Decision**: `runSearch(collection, requesterId, id, search)` calls the caller's `search(filters)` with the stored
  filters and returns its result unchanged. An unknown id is refused `not_found`.
- **Rationale**: FR-003 says "the same results as applying those filters by hand". Passing the same filters to the
  same search function guarantees that. Items removed since the save simply do not come back (spec.md edge case).

## R7. Ids

- **Decision**: ids are assigned in sequence per collection (`s1`, `s2`, …) from a counter stored in the collection.
- **Rationale**: deterministic, so the tests are repeatable, with no clock or randomness. An id is never reused after
  a delete.
- **Alternatives considered**: `crypto.randomUUID`, which is not deterministic in tests.
