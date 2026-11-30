# Implementation Plan: Adopter follow-ups from MCM on pdlc 0.2.10

**Branch**: `023-adopter-followups` | **Date**: 2026-11-30 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/023-adopter-followups/spec.md`

## Summary

- **Unmarked merge** ([R1](research.md)): `feature-merged.mjs` treats "none" like partial, with its own sentence.
- **The guard** ([R2](research.md), [R3](research.md)): `scripts/lib/title-marker.mjs` (new); `cmdOpen` in
  `forge-pr.mjs` takes an injectable `proposalOf(head)` and refuses an unmarked title for a proposal's branch.
- **Resumable stage move** ([R4](research.md)): `moveProposalStage` gains the `resumed` path; `backlog.mjs stage`
  prints "finished the move to <stage>".
- **Count detail** ([R6](research.md)): `detail` on `testCountBody` and `postTestCount`.
- **Numbering declaration** ([R5](research.md)): `hasBranchScope` stays; a new `declaresNumberingPatch(yaml)` in
  `setup-check.mjs` silences the warning.
- Contract files change (`proposal-stage.mjs`, `proposal-test-count.mjs`): regenerate
  `mcp-servers/pdlc/contract/library-files.json`; server 0.2.11.

## Technical Context

**Language/Version**: Node 22, ESM. **Dependencies**: none new.

**Testing**: `scripts:test` (feature-merged, forge-pr, proposal-stage, proposal-test-count, backlog), `pdlc:test`
(setup-check, contract-manifest).

**Constraints**: the server never reads `scripts/`; `scripts/` never references the server except `contract/`.

## Constitution Check

| Principle | Verdict | Notes |
| --- | --- | --- |
| Doc-impact sweep | ✅ planned | T001 |
| Security: write allowlist | ✅ | Fewer writes (no second comment); the guard only refuses |
| TDD | ✅ planned | Tests whose premise changed (020 US1-AC4) are rewritten to the new rule, not deleted |
| Monorepo layout, Nx | ✅ | No new target |

**Gate result**: passes; no ADR.

## Project Structure

```text
scripts/lib/title-marker.mjs                     # NEW
scripts/{feature-merged,forge-pr,backlog}.mjs
scripts/lib/{proposal-stage,proposal-test-count}.mjs
scripts/__tests__/{feature-merged,forge-pr,proposal-stage,proposal-test-count,title-marker}.test.mjs
mcp-servers/pdlc/src/setup-check.mjs, tests/unit/setup-check.test.mjs, contract/library-files.json
mcp-servers/pdlc/{package.json,manifest.json,ui/document-pane.html}
docs/runbooks/{pdlc,ci,backlog}.md, .claude/skills/forgejo-issues/SKILL.md, openwiki pages
specs/020-…/contracts/merge-plan-and-setup.md, specs/021-…/contracts/libraries.md (amended-by notes)
```
