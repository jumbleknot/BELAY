# Implementation Plan: Central session usage tracking

**Branch**: `017-central-usage-tracking` | **Date**: 2026-11-29 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/017-central-usage-tracking/spec.md` (proposal item #87)

**Scope (operator, 2026-11-29)**: spec and plan only. How the tracker is published from BELAY is an **open
structural decision** (research R9) for the maintainer, recorded in an ADR before any US4 task. Nothing is
implemented in this change.

## Summary

MCM's usage tracker (MCM feature 105) moves to BELAY as the Nx project `cc-usage` under `packages/cc-usage/`, with
its behaviour unchanged. The usage store stays where it is and is shared. Three things change:

- **Attribution**: every session and feature record carries its `repository`. A store migration marks every
  pre-move row `mcm`, which keeps MCM's history and totals.
- **Scope**: history questions default to the asking repository, and `--repo` widens them.
- **Adoption**: one install step registers the hooks and the skill at the user level, so consuming repositories
  hold no tracker files.

## Technical Context

**Language/Version**: JavaScript (ESM) on Node.js, the version BELAY's and MCM's dev containers provide (MCM 105 runs
on it today)

**Primary Dependencies**: none at runtime (Node built-ins and global `fetch`; research R2). Tests use `node:test`.

**Storage**: the existing shared usage store (PostgreSQL behind PostgREST on the homelab, deployed from MCM); one
idempotent migration adds `repository` (research R7)

**Testing**: `node:test` unit tests (MCM 105's 23 test files moved, plus new ones), and the store contract tests,
which stay in MCM

**Target Platform**: Linux dev containers of repositories where Claude Code sessions run (BELAY, MCM)

**Project Type**: CLI and library, with Claude Code hooks and a skill

**Performance Goals**: unchanged from MCM 105. The `hook` command returns without blocking the session; history
answers take as long as today.

**Constraints**:
- Counts only, never content (FR-004).
- Never fails or interrupts a session (FR-011).
- No tracker files in consuming repositories (FR-008, FR-009).
- No tailnet address in a tracked file (AGENTS.md).

**Scale/Scope**: 2 consuming repositories now; a handful later; one operator

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Note |
| --- | --- | --- |
| AI Assistant Constraints: technology-agnostic spec | Pass | spec.md names no technology; this plan holds the HOW |
| AI Assistant Constraints: behaviour-descriptive identifiers | Pass | No requirement ids in file or symbol names (`cc-usage`, `install`, `repository`) |
| Security: classification and authentication | Pass | Data classified internal (MCM 105). Client Credentials with a short-lived token is unchanged. The store validates tokens (MCM's side). |
| Security: secrets management | Pass | Values come from container environment generation and are never committed; `doctor` prints names, never values (research R5) |
| Security: least privilege | Pass | The `dev-usage-capture` client keeps its single `usage_writer` role. The forge token used for outcomes is read-only. |
| Security: dependency security | Pass | Zero runtime dependencies (research R2) |
| Test-Driven Development | Pass (planned) | tasks.md will carry RED/GREEN checkpoints. The moved tests must pass before any change, as the baseline. |
| Logging and monitoring | Pass | Unchanged: the local log and spool under `$CLAUDE_CONFIG_DIR/usage/`, with no content and nothing printed into the session |
| Common stack: pnpm and Nx | Pass | Nx project `cc-usage`, pnpm only (ADR-0001) |
| Structural decisions need the maintainer's yes and an ADR (AGENTS.md) | **Open, by design** | The publish mechanism (research R9) is undecided, and it blocks US4's tasks only. No new top-level folder (`packages/` exists); no new toolchain. |

**Post-design re-check (after Phase 1)**: unchanged. Two items are open:
- R9, which is the maintainer's decision;
- R6, which is measured as the first implementation task.

Neither is a violation.

## Project Structure

### Documentation (this feature)

```text
specs/017-central-usage-tracking/
├── spec.md
├── plan.md              # this file
├── research.md          # R1–R10; R9 is the open publishing decision
├── data-model.md        # the repository field, the feature id rule, the migration steps
├── quickstart.md        # validation, success criterion by criterion
├── contracts/
│   ├── cli.md           # changes to MCM 105's CLI contract
│   └── store-http.md    # changes to MCM 105's store contract
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks, not created by this command
```

### Source Code (repository root)

```text
packages/cc-usage/
├── project.json            # Nx project: test, lint (publish target added once R9 is decided)
├── package.json            # name, version, bin: cc-usage; no runtime dependencies
├── bin/cc-usage.mjs        # moved from MCM scripts/cc-usage.mjs; + install, --repo
├── lib/                    # moved from MCM scripts/lib/cc-usage/ (22 modules), argv-contract and is-main
│   └── repository.mjs      # new: the repository name from origin or project_dir (research R3)
├── weights.json            # moved from MCM scripts/cc-usage-weights.json
├── skill/usage/SKILL.md    # moved from MCM .claude/skills/usage/; commands rewritten to cc-usage
└── tests/
    ├── unit/               # moved from MCM scripts/__tests__/cc-usage-* (23 files) + new tests
    └── fixtures/           # moved from MCM scripts/__tests__/fixtures/cc-usage/

docs/runbooks/cc-usage.md   # adoption, configuration, doctor; links MCM's store runbook for the store itself
```

Elsewhere:
- **In MCM, as a follow-up change** (spec assumption): the migration in
  `infrastructure-as-code/docker/dev-usage/schema/`, the removal of the tracker and its tests, the install step, and
  the `MCM_*` → `CC_USAGE_*` names.
- **In BELAY's dev container:** the install step (its form depends on R9), and the `CC_USAGE_*` values added to the
  secrets-env generation.

**Structure Decision**: one Nx project under the existing `packages/` folder (research R10). The tracker becomes a
shared package that other repositories install, rather than BELAY's own tooling under `scripts/`.

## Phasing for tasks

1. **Baseline**: move the files with no behaviour change. MCM's 23 test files pass in BELAY unchanged, apart from
   import paths. Measure R6.
2. **Attribution and scope** (US1, US3): `repository`, `--repo`, the configuration fallback, and the
   privacy-allowlist entries.
3. **Store migration** (US2): written in MCM, applied, and checked against the snapshot.
4. **Install** (US4, part 1): `cc-usage install`, idempotent, user-level hooks and skill.
5. **Publish** (US4, part 2): **blocked on R9 and its ADR.**
6. **MCM follow-up**: done in MCM; quickstart §4 and §6.

## Complexity Tracking

No constitution violations to justify.
