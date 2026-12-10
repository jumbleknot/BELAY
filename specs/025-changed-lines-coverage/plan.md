# Implementation Plan: Changed code must be tested, and coverage cannot silently decline

**Branch**: `025-changed-lines-coverage` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

## Summary

One script, `scripts/coverage-gate.mjs`, runs as a step of the `guardrails` job after the test steps and reads the line
reports they write. It adds the changed-lines bar, the floor ratchet and the loosening check to the per-module 70% that
`check-coverage.mjs` keeps enforcing. Baseline: MCM `main`, feature 114.

## Decisions: what MCM learned, and what BELAY does with it

| # | MCM | BELAY |
| --- | --- | --- |
| R1 | Seven projects in four jobs: artifacts, manifests, a `coverage` job with `if: always()` | Every target already runs in one job on every PR, so **one step in that job**. A failed test stops the job before it, and the check is already required |
| R2 | V8 counts comment and blank lines; MCM drops them from the diff | Worse here: **Node's lcov lists EVERY source line** (measured: `config.mjs` has 74 lines and 74 `DA` records), comments as covered. Dropped from the changed lines **and** from the floor figure |
| R3 | Comment state is tracked per diff hunk, so a hunk that starts mid-comment is misread | Classified over the **whole file** on disk |
| R4 | The diff parser reads `+++ ` at line start as a header, though an added line may begin `++ `; and it assumes `b/` prefixes, which user git config changes | Hunk bodies are **skipped by count**; prefixes are forced on the command line |
| R5 | A policy change is compared with the merge-base; `decisions[]` is append-only | Same, in each project's existing `coverage-policy.yaml` |
| R6 | A cached test run restores no LCOV unless it is a declared output | `outputs` declared on both `test` targets |
| R7 | Floors come from the first CI run, rounded down, in the implementing PR | Measured 90.02% and 98.98%; recorded as 89 and 98, about a point under. 90 would leave one line of slack. Confirmed by the PR's run |
| R8 | A tier gates only if it is deterministic | `pdlc:integration` (real git, no network) gates; `integration-forge` does not |
| R9 | A hard-coded project list, held by a guard test | Discovered: **every Nx project must have a `coverage-policy.yaml`**. This closes the hole `unenforced-rules.md` records |
| R10 | Not met: MCM does not use Node's own test coverage | **Node's merged lcov is not deterministic**: 6 or 7 lines flip between runs on identical code (3 runs, 489 processes), which breaks R8. `scripts/lib/line-coverage.mjs` unions the raw per-process data instead: byte-identical in 3 runs. `check-coverage.mjs`'s 70% still reads Node's lcov (FR-007) |

## Technical Context

Node 26, ES modules, `yaml` (already a dependency). No new dependency, service, secret or job. The guardrails checkout
becomes full-history, for the merge-base.

## Policy keys added to each `coverage-policy.yaml`

`changedLines` (50-100), `totalFloor` (whole number, at least `floor`), `reports` (the LCOV files, all required),
`decisions` (append-only: `date`, `by`, `field`, `from`, `to`, `reason`).

## Constitution Check

| Principle | Verdict |
| --- | --- |
| Code Coverage, minimum 70% | Amended to 1.3.0: one Code Coverage Policy, written for future layers too; approved by the maintainer 2026-12-10 |
| TDD | Tests RED first (tasks.md) |
| Nx task runner | The tests run through Nx; the gate is a `scripts/` CI script run with `node`, as the `sast` job's gates are |
| Structural decision | None: no toolchain, dependency or folder |
| Doc-impact sweep | T001 |
