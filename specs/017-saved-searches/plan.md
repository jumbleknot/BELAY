# Implementation Plan: Saved searches

**Branch**: `017-saved-searches` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/017-saved-searches/spec.md` (proposal item #88)

**Note**: This feature is the subject of feature 016's acceptance run (016 quickstart §3 and §4). Proposal item #88
says its data is dummy data for testing. The operator decided on 2026-11-28 that this plan covers the saved-search
**domain rules only**, as a small shared package. The service, the app screens and storage are not built here (see
Complexity Tracking).

## Summary

Users save the current search filters under a name, list them, run one in a single action, rename and delete them.
Each user can keep up to 25, and they are private to that user. This plan builds those rules as a dependency-free
Node shared package, `packages/saved-searches/`. A future backend service and app use the package, and own storage,
sign-in and the screens. The package works on a plain, serialisable collection per user. That makes
"persist across sign-out" a storage round-trip that the package's own tests can check.

## Technical Context

**Language/Version**: JavaScript (ES modules), Node 26 in development and CI (the repository's pinned toolchain)

**Primary Dependencies**: none. Only Node built-ins, so `pnpm-lock.yaml` and `allowBuilds` do not change

**Storage**: N/A in this package. The collection serialises to and from plain JSON (`toJSON` / `fromJSON`). Choosing
the store belongs to the future service

**Testing**: `node:test` through a new Nx target, `saved-searches:test`, which also writes results for the
`guardrails` outcomes step (`--results=…`, as `pdlc:test` does)

**Target Platform**: any Node ≥ 20 (no platform APIs)

**Project Type**: shared library (`packages/<name>/`, constitution § Shared Packages)

**Performance Goals**: SC-004 ("as fast as a normal search"). Running a saved search adds only a lookup by id over at
most 25 entries before the caller's own search function runs. No separate target

**Constraints**: no I/O, no logging, no global state. All operations are pure, return a new collection and never
change their input

**Scale/Scope**: up to 25 saved searches per user (FR-008). About 6 exported operations and about 12 tests

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Note |
|---|---|---|
| AI Assistant Constraints: adherence, clarification | PASS | The deviation from the stack rules (below) was raised with the operator and decided on 2026-11-28 |
| Behaviour-descriptive identifiers | PASS | Names such as `saveSearch` and `SAVED_SEARCH_LIMIT`. Requirement ids appear only in provenance comments |
| Technology agnosticism | PASS | spec.md has no technology. This plan holds all of it |
| TDD (non-negotiable) | PASS | Every behaviour gets a RED test before its code. `tasks.md` will carry Verify RED and Verify GREEN commands |
| Test type integrity | PASS | Unit tests only. The package has no external dependency, so there are no doubles and no integration tier |
| Security | PASS (N/A) | No authentication, transport or secrets here. Ownership (FR-005) is checked against the owner id the caller passes in. The future service supplies that id from its verified session |
| Logging and monitoring | PASS (N/A) | The package does not log |
| pnpm and Nx only | PASS | A workspace package under `packages/*` (already in `pnpm-workspace.yaml`), with Nx targets `lint` and `test` |
| No new toolchain, dependency or top-level folder without approval | PASS | `packages/` exists. No dependency is added |
| Backend stack (Rust and Axum) and frontend stack (Expo) | **DEVIATION**, justified below | No service or app is built in this feature |

Re-check after Phase 1: unchanged. The design adds no dependency, no I/O and no new top-level folder.

## Project Structure

### Documentation (this feature)

```text
specs/017-saved-searches/
├── plan.md              # This file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   └── saved-searches-api.md   # the package's exported operations and error codes
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
packages/saved-searches/
├── package.json          # @belay/saved-searches, private, "type": "module", no dependencies
├── project.json          # Nx project "saved-searches": lint (node --check) and test (node:test with --results)
├── README.md             # what the package is for, and that it is the domain core only
├── src/
│   └── saved-searches.mjs
└── tests/
    └── unit/
        └── saved-searches.test.mjs

.forgejo/workflows/guardrails.yml   # adds the saved-searches lint and test steps; test results go to target/test-results/
```

**Structure Decision**: one shared package with one module and one unit test file. It gets the same results-file
wiring as the existing suites, so the `guardrails` outcomes comment for this merge includes the package's tests.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| No Rust/Axum backend service and no Expo screens, although spec.md describes a user-facing feature | BELAY has no Rust or Expo toolchain. Adding one needs the maintainer's approval and an ADR (AGENTS.md). The operator chose the domain rules only for this acceptance run (2026-11-28) | A full constitution plan cannot be merged without that toolchain decision. A plan with no code would create 0 tests, and then 016's §4 could not check test counting |
| FR-002, FR-003, FR-006 and FR-007 are met only at the domain level: list, run, the serialisable round-trip, and the empty-state message. No storage and no UI | Same as above | — |
