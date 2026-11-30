# Implementation Plan: The setup check verifies an adopter's copied contract files

**Branch**: `022-contract-file-checksums` | **Date**: 2026-11-30 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/022-contract-file-checksums/spec.md`

## Summary

- **The list**: `mcp-servers/pdlc/contract/library-files.json`, `{ "files": [{ "path", "sha256" }] }`, the sha256 of
  each file with CRLF normalised to LF ([research R1](research.md)). Nine files: `scripts/lib/{stage-trailer,
  proposal-marker,collect-test-results,spec-for-branch,proposal-stage,proposal-test-count}.mjs` and
  `scripts/__tests__/fixtures/stage-trailer/{read,render,transitions}.json`.
- **The generator**: `mcp-servers/pdlc/scripts/contract-manifest.mjs` (`--write` regenerates, `--check` exits 1 when
  stale), exporting `computeManifest(root)` for the test.
- **The guard**: `tests/unit/contract-manifest.test.mjs` compares `computeManifest(repo root)` with the committed list;
  the failure names the files and `node mcp-servers/pdlc/scripts/contract-manifest.mjs --write`. `pdlc:test` gains the
  listed paths as Nx **inputs** ([research R2](research.md)), so a change re-runs it.
- **`check_setup`**: a report-only `contract_files: { in_step: string[], missing: string[], out_of_step: string[],
  unchecked: string[] }` and, when any is not in step, a `contract_files_out_of_step` warning (`ok` unchanged).
  Server 0.2.10.

## Technical Context

**Language/Version**: Node 22, ESM. **Dependencies**: none new (`node:crypto`). **Storage**: one JSON file in `contract/`.

**Testing**: `pdlc:test` (fake forge raw route), `pdlc:lint` (the new script is syntax-checked).

**Constraints**: the server reads the list from `../contract/` like the form; it never reads `scripts/` at run time. The
generator and the test read BELAY's files; the independence guard scans `scripts/`, not `mcp-servers/`, so nothing in
`scripts/` gains a dependency on the server.

**Scale/Scope**: 1 list, 1 script, 1 module edit, 2 test files, `project.json` inputs, the hand-off guide, wiki refresh.

## Constitution Check

| Principle | Verdict | Notes |
| --- | --- | --- |
| Doc-impact sweep | ✅ planned | T001 |
| Security: write allowlist | ✅ | Read-only: nine raw reads on the default branch, as the form already does |
| Security: dependency security | ✅ | None new |
| TDD | ✅ planned | Guard and `check_setup` tests RED first; exact-shape assertions updated to the new shape |
| Test Type Integrity | ✅ | Unit tier |
| Monorepo layout, Nx as task runner | ✅ | Inputs declared on the existing target; no new target |

**Gate result**: passes; no ADR.

## Project Structure

```text
mcp-servers/pdlc/contract/library-files.json            # NEW
mcp-servers/pdlc/scripts/contract-manifest.mjs           # NEW
mcp-servers/pdlc/src/setup-check.mjs, src/tool-contract.mjs
mcp-servers/pdlc/tests/unit/{contract-manifest,setup-check}.test.mjs
mcp-servers/pdlc/project.json                            # test inputs
mcp-servers/pdlc/{package.json,manifest.json,ui/document-pane.html}, skill/proposal-intake/SKILL.md
docs/runbooks/pdlc.md, specs/014-pdlc-proposal-intake/contracts/tools.md, openwiki/runbooks/pdlc.md
```
