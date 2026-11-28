# Quickstart: Saved searches

## Prerequisites

A worktree of the feature branch with `CI=true pnpm install --frozen-lockfile` run in it.

## 1. The package's tests

```bash
pnpm nx run saved-searches:lint
pnpm nx run saved-searches:test
```

Expected: the lint is clean, and the tests pass with 0 failed and 0 skipped. They cover each row of
[contracts/saved-searches-api.md](contracts/saved-searches-api.md):

- save, list and run (US1, FR-001 to FR-003);
- the 26th save is refused `limit_reached` (FR-008);
- rename and delete (US2, FR-004);
- another user is refused `not_owner` (FR-005, FR-009);
- the empty-state message (US3, FR-007);
- a JSON round-trip keeps every search (FR-006, SC-003).

## 2. In CI

Open the PR. `guardrails` runs `saved-searches:lint` and `saved-searches:test` beside the existing suites. After the
merge, the `guardrails` run on `main` includes the package's test results in the outcomes comment on proposal item
#88. That comment is feature 016's quickstart §4.
