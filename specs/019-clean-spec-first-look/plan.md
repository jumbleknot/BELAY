# Implementation Plan: A clean spec from the first look

**Branch**: `019-clean-spec-first-look` | **Date**: 2026-11-30 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/019-clean-spec-first-look/spec.md`

## Summary

Two changes to how a spec begins.

1. **The pane hides the scaffold** ([research R1](research.md)). `start_spec` records a SHA-256 of the `spec.md` it
   writes as `scaffold_sha256` in the spec's state file. When the pane serves a spec (`show_document` and
   `read_pane_document`), any `spec.md` whose content still hashes to that value is sent as
   `{ path, content: '', drafting: true }`. The page renders a "being drafted in the chat" notice in place of an editor
   for such a file. `get_spec` is unchanged, so the assistant reads the real file. A state file without the field (a spec
   started before 0.2.8) is shown as today.
2. **The Input line names the proposal only** ([research R2, R3](research.md)). `fillTemplate` fills `$ARGUMENTS` with
   `Proposal #<n>: <title>` alone, and `start_spec` returns `proposal: { title, body }` so the session still has the full
   text. In VS Code, a registered local edit to `/speckit-specify` writes only the first line of a `Proposal #<n>: …`
   description on the Input line. The pick-up docs, the 016 contract and the Desktop skill follow. The server version
   goes to 0.2.8.

## Technical Context

**Language/Version**: Node 22, ESM (the `pdlc` server and `scripts/`)

**Primary Dependencies**: none new

**Storage**: the spec's existing state file gains one optional field

**Testing**: the `node:test` unit tier (`pdlc:test`, `scripts:test`), `pdlc:integration`, and the Spec Kit override gate

**Target Platform**: Claude Desktop (pdlc) and Claude Code in VS Code (Spec Kit)

**Project Type**: operator-tool MCP server, plus Spec Kit customisation

**Performance Goals**: N/A (one hash per pane read)

**Constraints**: the stage hook, `backlog.mjs stage` and `feature-merged` read only `Proposal #<n>` from the Input line
(`scripts/lib/proposal-marker.mjs`), so they are unaffected; their tests must pass unchanged (SC-003).

**Scale/Scope**: 3 server modules, the pane page, the Desktop skill, one Spec Kit skill edit and its registration, 4 docs,
3 wiki refreshes

## Constitution Check

*GATE: must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Verdict | Notes |
| --- | --- | --- |
| AI Assistant Constraints: technology-agnostic spec | ✅ | The Input line form and the pane notice are the tool's visible contract |
| AI Assistant Constraints: doc-impact sweep | ✅ planned | Terms in tasks T001 |
| Security: write allowlist | ✅ | No new write. The state file is already written by `worktree.update`; the page sends nothing new |
| Security: input validation, safe errors | ✅ | `proposal.body` is returned as data the skill already treats as data, not instructions. No new tool input |
| Security: dependency security | ✅ | No new package |
| TDD | ✅ planned | RED first for each behaviour. The old Input-line assertion is updated to the new premise, not deleted |
| Test Type Integrity | ✅ | Unit tier with the existing doubles; `pdlc:integration` keeps real git and scripts |
| Logging and audit | ✅ | Unchanged: no spec text or proposal body in audit lines |
| Spec Kit customisation | ✅ | A registered local edit (`LOCAL_EDITS` + runbook row), per `docs/runbooks/spec-kit.md`; the override gate checks it |
| Common stack, monorepo layout | ✅ | No new target, no new folder |

**Gate result**: passes. No ADR is needed: nothing structural changes. Re-checked after Phase 1 with no new violations.

## Project Structure

### Documentation (this feature)

```text
specs/019-clean-spec-first-look/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/start-and-pane.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
mcp-servers/pdlc/
├── src/spec-lifecycle.mjs         # fillTemplate: number and title only; start_spec records scaffold_sha256, returns proposal
├── src/document-pane.mjs          # spec files for the pane: a still-scaffold spec.md becomes { drafting: true }
├── src/tool-contract.mjs          # start_spec description
├── ui/document-pane.html          # the "being drafted" notice; version
├── skill/proposal-intake/SKILL.md # write from start_spec's proposal; keep the Input line
├── package.json, manifest.json    # 0.2.7 → 0.2.8
└── tests/unit/{spec-tools,document-pane,document-pane-page}.test.mjs, tests/integration/spec-lifecycle.integration.test.mjs
.claude/skills/speckit-specify/SKILL.md   # registered local edit: the Input line for a proposal pick-up
scripts/check-speckit-overrides.mjs       # LOCAL_EDITS entry
.claude/skills/forgejo-issues/SKILL.md, docs/runbooks/{backlog,spec-kit,pdlc}.md, specs/016-pdlc-spec-intake/contracts/tools.md
openwiki/runbooks/{backlog,spec-kit,pdlc}.md   # refreshed (V17) where their resource changed
```

**Structure Decision**: no new module. The pane's masking sits in `document-pane.mjs`, beside the two calls that serve
spec files to the page.
