# Implementation Plan: The `pdlc` Desktop route recognises a stage hook by its role

**Branch**: `018-pdlc-stage-hook-by-role` | **Date**: 2026-11-30 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/018-pdlc-stage-hook-by-role/spec.md`

## Summary

The Spec Kit check in `mcp-servers/pdlc/src/spec-kit-runner.mjs` gives each route-point hook a handling. It looks the
hook up by exact name in `HANDLED`, and only `speckit.belay.spec-stage` is listed as a stage hook, so MCM's
`speckit.mcm.spec-stage` falls through to `unsupported` and `start_spec` refuses. The fix adds one rule, checked after
the exact-name table ([research R1](research.md)): a command matching `^speckit\.[a-z0-9][a-z0-9-]*\.spec-stage$` is
handled by the server. Every other path through `classify()` stays the same. The feature-016 hook table (research R3,
plus a clause in the contract) and the runbook's hand-off and refusal row then state the naming rule. The server version
goes to 0.2.7, so the hand-off can name the first version that has the fix.

## Technical Context

**Language/Version**: Node 22, ESM (the `pdlc` server, as in feature 016)

**Primary Dependencies**: none new

**Storage**: N/A

**Testing**: the `node:test` unit tier (`pnpm nx run pdlc:test`), plus `pdlc:lint` and `pdlc:integration`, unchanged

**Target Platform**: Claude Desktop on the operator's workstation (stdio MCP server)

**Project Type**: operator-tool MCP server

**Performance Goals**: N/A (one regex test per hook)

**Constraints**: FR-003: nothing that is not a stage hook may become handled. The pattern is anchored at both ends,
and the extension segment allows no dot.

**Scale/Scope**: one source file, two test files, one new fixture, three docs, one wiki refresh

## Constitution Check

*GATE: must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Verdict | Notes |
| --- | --- | --- |
| AI Assistant Constraints: technology-agnostic spec | ✅ | Hook names and refusal codes are the tool's external contract, as in 016 |
| AI Assistant Constraints: doc-impact sweep | ✅ planned | Terms: `spec-stage`, `spec_hook_unsupported`, `HANDLED`. Hits: 016 research R3, the 016 contract, the runbook, and the wiki page that summarises it |
| Security: write allowlist (Operator-Tool MCP Servers) | ✅ | Unchanged. The rule widens which hooks count as *handled by the server*. It never runs a target hook, and it adds no write |
| Security: the route guard | ✅ | A stage hook is safe to take over because `start_spec` already makes the stage change itself (`moveStage`, [research R2](research.md)). Any other mandatory hook still refuses, near-miss names included (FR-003, tested) |
| Security: dependency security | ✅ | No new package |
| TDD | ✅ planned | RED first for the MCM fixture and the `start_spec` acceptance. The near-miss guards pass before the change by design, so they are proven by mutation (see tasks) |
| Test Type Integrity | ✅ | Unit tier only, with fixtures |
| Logging and audit | ✅ | Unchanged |
| Common stack: pnpm, Nx | ✅ | Existing targets only |
| Monorepo layout | ✅ | One fixture beside the others; no new folder outside it |

**Gate result**: passes. No ADR is needed: this is not a structural decision. ADR-0006 records BELAY's own hooks, which
do not change, so it is left as written. The amendment lives in 016's research R3, marked as amended by 018. The check
was re-run after Phase 1 and found no new violations.

## Project Structure

### Documentation (this feature)

```text
specs/018-pdlc-stage-hook-by-role/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/hook-classification.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
mcp-servers/pdlc/
├── src/spec-kit-runner.mjs              # the role rule in classify()
├── package.json, manifest.json          # 0.2.6 → 0.2.7
└── tests/
    ├── fixtures/spec-kit/mcm-like/      # new: belay-like's scripts and prompts, with MCM's hook block
    └── unit/spec-kit-runner.test.mjs, spec-tools.test.mjs
specs/016-pdlc-spec-intake/research.md (R3), contracts/tools.md (the check_spec_kit row)
docs/runbooks/pdlc.md                    # hand-off item 4, the BELAY-file table, the refusal row, the minimum version
openwiki/runbooks/pdlc.md                # refreshed (V17)
```

The near-miss cases copy `mcm-like/` to a temporary folder and rewrite its `extensions.yml`, so no second fixture is
needed.

**Structure Decision**: no new module. The rule sits beside `HANDLED`, where every other handling decision lives.
