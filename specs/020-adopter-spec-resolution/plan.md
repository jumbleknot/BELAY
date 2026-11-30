# Implementation Plan: Proposal intake that finds the right spec in every adopting repository

**Branch**: `020-adopter-spec-resolution` | **Date**: 2026-11-30 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/020-adopter-spec-resolution/spec.md`

## Summary

1. **One rule for "which spec belongs to this branch"** ([research R1](research.md)). A new pure module,
   `scripts/lib/spec-for-branch.mjs`, takes a branch name and the list of spec folder names and answers
   `{ folder }`, `{ none }` or `{ ambiguous: [...] }`: an exact match on the branch's last segment wins, otherwise the
   folders sharing its leading feature number (or `YYYYMMDD-HHMMSS` timestamp).
2. **Close-on-merge** (`scripts/feature-merged.mjs`) lists `specs/` at the merge commit (`git ls-tree`) and uses that
   rule. It reads the pull request's title (from the forge, else from the merge commit's subject) and parses the
   title marker ([research R2](research.md)). `[Partial Feature]`: one "partly merged" comment, idempotent by a hidden
   marker, no label or state change. `[Full Feature]` or none: today's close; with none, the comment says so.
3. **The planning hook** (`scripts/feature-dir.mjs`) resolves `SPECIFY_FEATURE_DIRECTORY`, then the branch by the same
   rule, then `feature.json`; it rewrites a `feature.json` that disagrees with the branch and says what it replaced
   ([research R3](research.md)).
4. **`check_setup`** gains a report-only `warnings` array ([research R4](research.md)):
   `feature_json_tracked`, `numbered_branches_unscoped`, `branches_unchecked`. `ok` is unchanged. Server 0.2.9.
5. **Docs**: the label rule, the title markers and the three adoption traps in the hand-off guide; the 014 and 016
   contracts amended; the skills and runbooks that state the old rules.

## Technical Context

**Language/Version**: Node 22, ESM (`scripts/` and the `pdlc` server)

**Primary Dependencies**: none new

**Storage**: none (`.specify/feature.json` is local, ignored state; the server keeps none)

**Testing**: `node:test` unit tier (`scripts:test`, `pdlc:test`), `pdlc:integration`

**Target Platform**: Forgejo Actions (close-on-merge), Claude Code (planning hook), Claude Desktop (`check_setup`)

**Project Type**: repository scripts and an operator-tool MCP server

**Performance Goals**: N/A. `check_setup` lists branches with the existing pager, capped at 10 pages (500 branches)

**Constraints**: the `pdlc` server must not import from `scripts/` (`pdlc-independence` guard), so `check_setup` has
its own small branch test, not `spec-for-branch.mjs`. No Spec Kit-owned file changes (FR-007).

**Scale/Scope**: 1 new library, 2 scripts, 1 server module, the fake forge, ~8 docs, wiki refreshes

## Constitution Check

*GATE: must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Verdict | Notes |
| --- | --- | --- |
| AI Assistant Constraints: technology-agnostic spec | ✅ | Tool names are the users' vocabulary (checklist note) |
| AI Assistant Constraints: doc-impact sweep | ✅ planned | T016 to T019 |
| Security: write allowlist | ✅ | `check_setup` stays read-only. Close-on-merge's only new write is one comment on the proposal it already writes to |
| Security: input validation, safe errors | ✅ | A PR title is data: only an exact suffix match is used; branch names in warnings are shown, never run |
| Security: dependency security | ✅ | No new package |
| TDD | ✅ planned | RED first per behaviour; the exact-shape `check_setup` assertions are updated to the new shape, not deleted |
| Test Type Integrity | ✅ | Unit tier with the existing doubles (fake forge, temp git repos) |
| Logging and audit | ✅ | One log line per decision in close-on-merge, as today |
| Spec Kit customisation | ✅ | Project-owned skill text only; no Spec Kit-owned file |
| Common stack, monorepo layout | ✅ | No new target or folder (`scripts/lib/` exists) |

**Gate result**: passes, no ADR needed. Re-checked after Phase 1 with no new violations.

## Project Structure

### Documentation (this feature)

```text
specs/020-adopter-spec-resolution/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/merge-plan-and-setup.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
scripts/lib/spec-for-branch.mjs                   # NEW: branch → spec folder
scripts/feature-merged.mjs                        # lookup by number; title marker; partial comment
scripts/feature-dir.mjs                           # resolution order; replace a stale feature.json
scripts/__tests__/{spec-for-branch,feature-merged,feature-dir}.test.mjs
mcp-servers/pdlc/src/setup-check.mjs              # warnings
mcp-servers/pdlc/src/tool-contract.mjs            # check_setup description
mcp-servers/pdlc/tests/unit/setup-check.test.mjs, tests/unit/helpers/fake-forge.mjs (branches route)
mcp-servers/pdlc/{package.json,manifest.json,ui/document-pane.html}   # 0.2.8 → 0.2.9
mcp-servers/pdlc/skill/proposal-intake/SKILL.md  # relay warnings
docs/runbooks/{pdlc,ci,backlog,spec-kit}.md, .claude/skills/{forgejo-issues,speckit-belay-feature-dir}/SKILL.md
specs/014-pdlc-proposal-intake/contracts/tools.md, specs/016-pdlc-spec-intake/contracts/{feature-merged,tools}.md
openwiki/runbooks/*                               # refreshed (V17) where their resource changed
```

**Structure Decision**: the shared rule lives in `scripts/lib/` beside `stage-trailer.mjs` and `proposal-marker.mjs`,
the other files an adopter copies.
