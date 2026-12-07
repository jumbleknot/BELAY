# Implementation Plan: pdlc settings survive an upgrade

**Branch**: `024-pdlc-settings-survive-upgrade` | **Date**: 2026-12-06 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/024-pdlc-settings-survive-upgrade/spec.md`

## Summary

The `pdlc` server keeps its own copy of its four settings, so a newer `.mcpb` installed over an older one starts with
nothing to type. The copy is `%LOCALAPPDATA%\pdlc\settings.json`. Three values are stored in plain text. The token is
stored only as a Windows DPAPI (`CurrentUser`) blob, made by the built-in Windows PowerShell 5.1 at its absolute
path. The token goes in on stdin and the blob comes back on stdout.

At startup each setting is resolved from two sources:

- the host's value, when it is non-empty;
- otherwise the saved value.

All four then go through today's unchanged `loadConfig`. After the transport connects, the server saves the set, but
only if it changed. The four manifest settings become optional.

The change is allowed by constitution 1.2.0 and recorded in ADR-0008. Both are in this PR, with the operator's
approval of 2026-12-06. The feature also measures what Claude Desktop keeps on install-over and on reinstall, and
records it in the runbook.

## Technical Context

**Language/Version**: Node ESM. The source keeps to Node 20 syntax, because the bundle runs on Claude Desktop's own
Node (v24, measured). Development and CI use Node 26.

**Primary Dependencies**: none new. The server uses `node:fs`, `node:child_process` and `node:path`. Windows
PowerShell 5.1 (`System.Security.ProtectedData`) is already a host prerequisite.

**Storage**: one JSON file, `%LOCALAPPDATA%\pdlc\settings.json` ([data-model.md](data-model.md)).

**Testing**: `node --test`:

- unit and contract tests (`pdlc:test`), with doubles for the protector and `execFile`;
- integration (`pdlc:integration`), on the real file system with no doubles;
- workstation measurements ([quickstart.md](quickstart.md)) for DPAPI and the host's behaviour, recorded in the
  runbook.

**Target Platform**: Windows workstation, Claude Desktop (Microsoft Store build). Saved settings are off where
`LOCALAPPDATA` is unset (Linux dev container, CI).

**Project Type**: operator-tool MCP server (`mcp-servers/pdlc`).

**Performance Goals**: at most one DPAPI call before the server is ready, expected under 1 s (research R4, measured).
Saving happens after readiness.

**Constraints**:

- The token, and its blob, never appear in argv, the environment of any child except git's existing `GIT_CONFIG_*`,
  logs, results, or any other file (FR-007, constitution 1.2.0).
- There is no new dependency, and none with an install script.

**Scale/Scope**: one operator, one machine, four values.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Verdict | Notes |
| --- | --- | --- |
| Operator-tool: narrowest-scope credential + **saved settings across an upgrade** (1.2.0) | ✅ | One file, outside the install folder, user-private, token under DPAPI `CurrentUser`, the host value wins, removal in the runbook. The amendment is in this PR (ADR-0008) |
| Data Protection: Secrets Management, Encryption at Rest | ✅ by stated exception | 1.2.0 names this class's one file as the exception. DPAPI's key is held by the OS, apart from the file |
| Operator-tool: write allowlist | ✅ planned | The saved-settings path is the only new write. `writeSaved` refuses any other target before any fs call (T010/T013/T014), and no tool can reach it |
| Logging: sensitive data prohibition; Audit Logging | ✅ planned | The redactor gets the token and the blob. The startup line names sources only. A saved change is logged as INFO `saved_settings_written`, naming settings without values (C6) |
| TDD, Test Type Integrity | ✅ planned | RED/GREEN per task. The integration test covers only the file functions, on the real file system with no doubles. The protector is kept out of file I/O by design. DPAPI itself is a workstation measurement (T024), because CI has no Windows host |
| Operator-tool testing tiers (fail, never skip, for want of a credential) | ✅ | No credential is needed. The real DPAPI round trip is a workstation step in quickstart.md and the runbook. It is not a CI test that skips |
| Monorepo layout, Nx, pnpm | ✅ | No new target, no new dependency |
| Doc-impact sweep | ✅ planned | The pdlc runbook and its wiki page, `secrets-management` (canonical), the pdlc README, the manifest descriptions. ADR-0008, the constitution page and the index were already refreshed |
| Structural decision asked, not taken | ✅ | The operator approved on 2026-12-06: option 1, then option A with an amendment. ADR-0008 records it |

**Gate result**: passes. The amendment and the ADR are in the same PR. **Post-design re-check**: passes, with no new
violation. The design adds one file and one PowerShell call, both inside the amended rule.

## Project Structure

### Documentation (this feature)

```text
specs/024-pdlc-settings-survive-upgrade/
├── plan.md
├── research.md            # R1–R9
├── data-model.md          # Setting, Saved settings, resolution, transitions, log line
├── quickstart.md          # gating commands + workstation measurements
├── contracts/
│   └── saved-settings.md  # C1–C6
├── checklists/requirements.md
└── tasks.md               # /speckit-tasks
```

### Source Code (repository root)

```text
mcp-servers/pdlc/
├── manifest.json                     # four settings optional; descriptions; version 0.2.13
├── package.json                      # version 0.2.13
├── src/
│   ├── config.mjs                    # unchanged validation; + isEmptyHostValue (C2)
│   ├── saved-settings.mjs            # NEW: settingsPath, readSavedRecord/writeSaved (file only, write-allowlisted),
│   │                                 #      readSaved/buildRecord (+protector), resolveSettings, saveIfChanged
│   ├── dpapi.mjs                     # NEW: protect/unprotect through powershell.exe at its absolute path, stdin/stdout only
│   └── server.mjs                    # main(): resolve → loadConfig → redactor(token, blob) → connect → save-if-changed
└── tests/
    ├── unit/
    │   ├── saved-settings.test.mjs   # NEW: resolution table, precedence, unreadable/format, write-only-when-changed
    │   ├── dpapi.test.mjs            # NEW: argv constant, token only on stdin, absolute path, env minimal, timeout
    │   ├── config.test.mjs           # + empty-placeholder normalisation
    │   ├── manifest.test.mjs         # updated at the cause: required:false, sensitive kept, env wiring unchanged
    │   ├── server-startup.test.mjs   # + start from saved, host wins, invalid host saves nothing; LOCALAPPDATA = temp
    │   └── secret-sinks.test.mjs     # + startup from saved: token and blob absent from stderr/argv
    └── integration/
        └── saved-settings.integration.test.mjs  # NEW: writeSaved/readSavedRecord on the real fs, no doubles:
                                                 #      atomic replace, concurrent writers, stale tmp, allowlist refusal

docs/runbooks/pdlc.md                 # upgrade steps, measured table rows, removal steps, skill zip still manual
openwiki/runbooks/pdlc.md             # refreshed (V17)
openwiki/invariants/secrets-management.md   # the pdlc token's second at-rest copy (canonical page)
mcp-servers/pdlc/README.md            # settings section
```

**Structure Decision**: two new modules beside `config.mjs` keep the change narrow:

- `saved-settings.mjs` is pure logic plus file I/O, and is injectable for tests.
- `dpapi.mjs` is the only place PowerShell is called for this, with an `execFile` seam like `spec-kit-runner.mjs`.

`loadConfig` stays the single validation path.

## Complexity Tracking

No unjustified violations. The one exception the design relies on, a credential in a server-written file, is made
explicit by the constitution 1.2.0 amendment and ADR-0008, rather than tracked here as a deviation.
