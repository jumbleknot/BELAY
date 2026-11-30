# Implementation Plan: The proposal stage change and test-count comment as importable libraries

**Branch**: `021-backlog-stage-library` | **Date**: 2026-11-30 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/021-backlog-stage-library/spec.md`

## Summary

Two new modules beside the stage-trailer and marker libraries an adopter already copies
([research R1](research.md)):

- `scripts/lib/proposal-stage.mjs`: `moveProposalStage(port, { number, target, branch, spec })` → `{ status: 'moved' |
  'already', from }`, or throws `ProposalStageRefusal` (nothing written). Validation of the target, the trailer, the
  issue checks, the idempotent no-op, the transition table, the comment text, comment-then-label order.
- `scripts/lib/proposal-test-count.mjs`: `postTestCount(port, { specText, point, head, branch, count, base, delta })`
  → `{ posted: n }` or `{ skipped: reason }`, with `testCountBody(...)` exported for the wording.

The **port** is six functions (data-model.md). `backlog.mjs` builds it from its connection (`c.call`), keeps parsing,
`--spec`/`spec.md` existence checks, credentials, the origin guard, counting and output, and maps a refusal to
`BacklogError(EXIT.usage)`. Forge errors pass through, so exit codes 3, 4 and 5 are unchanged.

## Technical Context

**Language/Version**: Node 22, ESM. **Primary Dependencies**: none new. **Storage**: none.

**Testing**: `node:test` (`scripts:test`): new library tests with a fake port; the existing `backlog.test.mjs` `stage`
and `record-tests` tests unchanged (SC-001).

**Constraints**: the libraries import only `./stage-trailer.mjs` and `./proposal-marker.mjs`; no `node:fs`, no env, no
`process` (an adopter's tool owns those).

**Scale/Scope**: 2 new libraries, `backlog.mjs`, 2 test files, the hand-off guide, the backlog runbook's file list.

## Constitution Check

| Principle | Verdict | Notes |
| --- | --- | --- |
| Doc-impact sweep | ✅ planned | T001 |
| Security: write allowlist | ✅ | The origin-repository guard stays in `backlog.mjs`, in front of every port call |
| Security: safe errors | ✅ | Refusal messages are today's; no credential reaches the library |
| TDD | ✅ planned | Library tests RED first; the CLI tests are the regression net, unchanged |
| Test Type Integrity | ✅ | Unit tier only |
| Common stack, monorepo layout | ✅ | `scripts/lib/` exists |

**Gate result**: passes; no ADR (no structural change).

## Project Structure

```text
scripts/lib/proposal-stage.mjs, scripts/lib/proposal-test-count.mjs      # NEW
scripts/backlog.mjs                                                       # stage and record-tests become thin wrappers
scripts/__tests__/proposal-stage.test.mjs, proposal-test-count.test.mjs  # NEW
docs/runbooks/pdlc.md (hand-off table), docs/runbooks/backlog.md (if it lists files), openwiki refresh
```
