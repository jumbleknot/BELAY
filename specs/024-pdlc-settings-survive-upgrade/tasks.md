---

description: "Task list for feature 024 — pdlc settings survive an upgrade"
---

# Tasks: pdlc settings survive an upgrade

**Input**: Design documents from `/specs/024-pdlc-settings-survive-upgrade/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/saved-settings.md, quickstart.md

**Tests**: REQUIRED (constitution "Test-Driven Development"). Every test task carries a **Verify RED**, and its paired
implementation task a **Verify GREEN** (`docs/templates/feature-test-tasks-template.md`). node's flags go **before**
the test path (instrument trap: `node --test <file> --test-name-pattern x` runs everything).

**Organization**: by user story. US1 and US2 are both P1 and share one resolution module, so US2's tests extend US1's
files. US3 (measure) and US4 (forget) are runbook work, and US3 runs on the workstation.

## Format: `[ID] [P?] [Story] Description`

Paths are relative to the repository root. `P` = `mcp-servers/pdlc`.

---

## Phase 1: Setup

- [x] T001 **Doc-impact sweep** (constitution "Documentation"). Terms that change meaning:
  - the four settings being *required*;
  - "replace / reinstall" as the update step;
  - "nothing updates itself";
  - the token being held *only* in the extension's setting;
  - `PDLC_*` names, `user_config`, `0.2.12`, "Claude Extensions Settings".

  Command per term: `git grep --untracked -n -F "<term>" -- '*.md' ':!specs/' ':!docs/proposals/' ':!docs/decisions/'`
  (run 2026-12-06, while generating this file). Hits:
  - `docs/runbooks/pdlc.md:95` "Replace the earlier version when updating" → T031
  - `docs/runbooks/pdlc.md:96` "Each is required" → T031
  - `docs/runbooks/pdlc.md:64` "Store it only in the extension's" setting → T031
  - `docs/runbooks/pdlc.md:102` the token row ("A sensitive setting …") → T031
  - `docs/runbooks/pdlc.md:124` "reinstall the `.mcpb` … Nothing updates itself" → T031
  - `docs/runbooks/pdlc.md:126` "Rebuild after feature 016 … reinstall": a dated 016 instruction → no change, history
  - `docs/runbooks/pdlc.md:140` measured row "Where a `sensitive` setting is stored": dated measurement, kept. The new
    rows sit beside it → T027
  - `docs/runbooks/pdlc.md:302-303` startup failure names the setting: still true. Add "(from the saved settings)"
    and "the saved copy could not be read" → T031
  - `openwiki/runbooks/pdlc.md:36-37` "held only in the extension's sensitive setting" → T033
  - `openwiki/runbooks/pdlc.md:69` "Rebuild and re-upload … Nothing updates itself" → T033
  - `openwiki/invariants/secrets-management.md:22` the `pdlc` token's storage cell → T032
  - `docs/runbooks/ci.md:73`, `openwiki/invariants/testing-tiers.md:32`, `openwiki/invariants/secrets-management.md:21`:
    `PDLC_FORGE_TOKEN` in the live-forge tier → no change: that tier sets the variable for a child process with no
    `LOCALAPPDATA` handling. Saved settings are off when `LOCALAPPDATA` is unset only on non-Windows. See T030
  - `docs/porting/pdlc-core-tools.md:342` O-06 "Nothing updates itself: the operator reinstalls" → no change: the
    operator still installs the new build. Saved settings are a BELAY implementation choice, not a porting
    obligation, and O-05 ("no general file-write path") still holds, because the one path is fixed
  - `mcp-servers/pdlc/README.md:35` "The token never appears in argv, results, logs or `.git/config`" → T034
  - `user_config`, `0.2.12`, "set it in the extension's settings" → no hits in docs
- [x] T002 **Record the test baseline**: `node scripts/backlog.mjs record-tests --spec specs/024-pdlc-settings-survive-upgrade --point baseline`.
  Record the count and commit here. This spec is not from a proposal, so nothing is posted, and that is not a failure.
  - **Done 2026-12-06**: 2124 test declarations at `5e6f02b`, exit 0, "not from a proposal … nothing posted".
    `pdlc:test` on the unchanged tree: 441 passed, 0 skipped (T003).
- [x] T003 Set up the worktree for Nx targets: `CI=true pnpm install --frozen-lockfile` in
  `/home/coder/worktrees/pdlc-settings-survive`, replacing the `node_modules` symlink (AGENTS.md worktree rule).
  **Done when**: `pnpm nx run pdlc:test --output-style=static` passes on the unchanged tree, and its pass count is
  recorded in T002.

---

## Phase 2: Foundational (blocks every story)

- [x] T004 [P] Write unit tests for host-value normalisation in `P/tests/unit/config.test.mjs`. `isEmptyHostValue(v)`
  is true for `undefined`, `''`, `'   '` and `'${user_config.forge_url}'` (contracts C2, research R2), and false for a
  real value. `loadConfig` is unchanged for real values.
  - **Scenarios covered**: FR-002 (empty falls back), C2
  - **Verify RED**: `node --test --test-name-pattern "isEmptyHostValue" mcp-servers/pdlc/tests/unit/config.test.mjs` → expected: failing — `isEmptyHostValue is not a function` (SyntaxError on the import)
- [x] T005 Implement `isEmptyHostValue` in `P/src/config.mjs` (prerequisite: T004 verified RED).
  - **Verify GREEN**: the T004 command → 0 failures; then `node --test mcp-servers/pdlc/tests/unit/config.test.mjs` all pass
- [x] T006 [P] Write unit tests for the DPAPI adapter in `P/tests/unit/dpapi.test.mjs`, with an injected `execFile`
  double (research R3):
  - `protect(token)` runs `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` by absolute path, with
    `-NoProfile -NonInteractive -EncodedCommand <constant>`;
  - the canary token appears **only** in the child's stdin, never in `file`, `args` or `env`;
  - `env` holds only `SystemRoot`, `USERPROFILE`, `LOCALAPPDATA`, `TEMP`, and `timeout` is 30000;
  - `unprotect(blob)` sends the blob on stdin and returns stdout trimmed;
  - a non-zero exit or timeout rejects with `DpapiError`, whose message holds neither the token nor the blob;
  - the encoded script is identical across calls, so it is a constant;
  - on a non-win32 `platform`, `createDpapi` returns `null`.
  - **Scenarios covered**: FR-006, FR-007 (argv/env), C5
  - **Verify RED**: `node --test mcp-servers/pdlc/tests/unit/dpapi.test.mjs` → expected: failing — `Cannot find module '../../src/dpapi.mjs'`
- [x] T007 Implement `P/src/dpapi.mjs`: `createDpapi({ env, platform, execFile })` → `{ protect, unprotect } | null`.
  The PowerShell script uses `Add-Type -AssemblyName System.Security`, `[Security.Cryptography.ProtectedData]` with
  `CurrentUser` and entropy `pdlc-saved-settings-v1`, reads stdin, and writes base64 or plain text to stdout (data-model.md
  `Saved settings.forge_token.dpapi`). Prerequisite: T006 verified RED.
  - **Verify GREEN**: the T006 command → 0 failures
- [x] T008 [P] Write unit tests for reading and resolving in `P/tests/unit/saved-settings.test.mjs`, with an
  in-memory fs and a protector double:
  - `settingsPath({LOCALAPPDATA})` is `<LOCALAPPDATA>\pdlc\settings.json`, and `null` when `LOCALAPPDATA` is unset or
    relative (research R1);
  - `readSaved` treats a missing file, non-JSON, or `format !== 1` as all-missing;
  - a non-string field makes that one value missing;
  - an `unprotect` rejection makes the token missing with `tokenUnreadable: true` (data-model.md
    `Saved settings.format`, `Saved settings.forge_token.dpapi`);
  - `resolveSettings(hostEnv, saved)` follows the resolution table exactly (data-model.md `Setting` resolution),
    returning `{ env, sources }`.
  - **Scenarios covered**: US1-AC1, US1-AC3, FR-002, FR-009
  - **Verify RED**: `node --test mcp-servers/pdlc/tests/unit/saved-settings.test.mjs` → expected: failing — `Cannot find module '../../src/saved-settings.mjs'`
- [x] T009 Implement `settingsPath`, `readSavedRecord` (file only), `readSaved` (record + `unprotect`) and
  `resolveSettings` in `P/src/saved-settings.mjs`. They read data-model.md `Saved settings.forge_url`,
  `Saved settings.forge_owner`, `Saved settings.clone_root` (a non-string makes that value missing) and
  `Saved settings.format`. Prerequisite: T008 verified RED.
  - **Verify GREEN**: the T008 command → 0 failures

**Checkpoint**: normalisation, the protector and resolution exist and are unit-tested. Nothing is wired yet.

---

## Phase 3: User Story 1 — Upgrade without retyping anything (P1) 🎯 MVP

**Goal**: a server started with every host setting empty runs with the values a previous run saved.

**Independent Test**: start the entry point with empty settings, a temp `LOCALAPPDATA` holding a saved file and a
protector double. `list_repos` works, and the `started` line shows every source `saved`.

### Tests for User Story 1

- [x] T010 [P] [US1] Write unit tests for saving in `P/tests/unit/saved-settings.test.mjs`. Saving is split so that
  file I/O never needs a protector (D1):
  - `buildRecord(values, protector)` returns the shape in data-model.md `Saved settings`, with `format: 1`, the token
    only as `forge_token.dpapi`, and `saved_by` set to the server version;
  - `saveIfChanged({ path, values, previous, protector, writeSaved })` calls `writeSaved` only when a value differs
    from `previous` (the token is compared after `unprotect`), and returns the names of the changed settings, or `[]`;
  - **write allowlist (FR-008, constitution)**: `writeSaved(target, record, { allowed })` refuses, with `WriteRefused`
    and nothing written, any `target` other than `allowed` (the `settingsPath(env)` result). It only ever creates
    `<allowed>.<pid>-<rand>.tmp` siblings;
  - with an in-memory fs: `writeSaved` writes tmp then renames, retries `rename` on `EPERM`/`EBUSY` up to 5 times,
    creates the folder only if it is missing, and deletes `*.tmp` older than one hour after a successful save.
  - **Scenarios covered**: US1-AC1, FR-004, FR-008, FR-010
  - **Verify RED**: `node --test --test-name-pattern "saveIfChanged|buildRecord|writeSaved" mcp-servers/pdlc/tests/unit/saved-settings.test.mjs` → expected: failing — `saveIfChanged is not a function`
- [x] T011 [P] [US1] Write startup tests in `P/tests/unit/server-startup.test.mjs`. The existing spawned-process
  tests keep today's behaviour, and each one now sets `LOCALAPPDATA` to a fresh temp folder, so a real saved file can
  never leak in. A spawned child cannot take an injected protector, so the **new** cases call
  `main({ env, stderr, dpapi, transport })` **in-process**, with a captured stderr stream, a protector double and an
  in-memory MCP transport:
  1. A start with empty settings and a pre-written `settings.json` resolves every value and connects.
  2. Its `started` line carries `settings: {forge_url:"saved", …}` (contracts C6).
  3. A first start with host values and no file writes `settings.json` after connecting, and logs one INFO
     `saved_settings_written` naming the four settings and holding no value (D3, contracts C6).
  4. A second start with the same values writes nothing and logs no `saved_settings_written`.
  - **Scenarios covered**: US1-AC1, FR-004, FR-011, C6
  - **Verify RED**: `node --test --test-name-pattern "saved settings" mcp-servers/pdlc/tests/unit/server-startup.test.mjs` → expected: failing — exits naming `PDLC_FORGE_URL is not set`
  - **Done**: 4 failing as expected; the fifth case (off without a protector) already passed, because it guards
    today's behaviour. The new cases carry `{ timeout: 5000 }`: without it, today's `main()` ignores the injected
    transport and holds stdio open, so RED was a hang, not a failure.
- [x] T012 [P] [US1] Extend `P/tests/unit/secret-sinks.test.mjs`: start `main()` from saved settings with the
  canary token and a recognisable blob (`BLOB-CANARY-…`). Neither the canary nor the blob appears in any stderr line,
  any tool result, or any `execFile` argv (git and PowerShell).
  - **Scenarios covered**: US1-AC2, FR-007, SC-003, C5
  - **Verify RED**: `node --test --test-name-pattern "saved settings" mcp-servers/pdlc/tests/unit/secret-sinks.test.mjs` → expected: failing — the startup from saved settings exits before any tool runs
- [x] T013 [P] [US1] Write `P/tests/integration/saved-settings.integration.test.mjs` on the **real file system** in a
  temp `LOCALAPPDATA`, with no doubles of any kind. It exercises only the file functions, `writeSaved` and
  `readSavedRecord`, with records whose `forge_token.dpapi` is an opaque string. No protector is involved, so nothing
  is substituted (constitution "Test Type Integrity"). The real DPAPI round trip is the workstation step T024.
  - two `writeSaved` calls racing on different records leave exactly one complete, parseable file holding one of
    them, and no `*.tmp` files;
  - a crash simulated between tmp-write and rename (tmp left behind) leaves `readSavedRecord` returning the previous
    record;
  - a stale tmp file older than an hour is removed by the next write;
  - a `writeSaved` to any path other than the allowed one is refused, and the directory listing is unchanged (FR-008).
  - **Scenarios covered**: FR-008, FR-010, edge cases "damaged or partly written", "two processes at once"
  - **Verify RED**: `node --test mcp-servers/pdlc/tests/integration/saved-settings.integration.test.mjs` → expected: failing — `writeSaved is not a function`

### Implementation for User Story 1

- [x] T014 [US1] Implement `buildRecord`, `saveIfChanged` and the guarded `writeSaved` in `P/src/saved-settings.mjs`.
  They write data-model.md `Saved settings.format`, `Saved settings.forge_url`, `Saved settings.forge_owner`,
  `Saved settings.clone_root`, `Saved settings.forge_token.dpapi` and `Saved settings.saved_by`. `writeSaved` checks
  its target against the allowed path **before** any fs call (FR-008). Prerequisite: T010 and T013 verified RED.
  - **Verify GREEN**: the T010 and T013 commands → 0 failures
- [x] T015 [US1] Wire `P/src/server.mjs` `main({ env, stderr, dpapi })`:
  1. `settingsPath(env)`, then `readSaved`, then `resolveSettings`.
  2. `loadConfig(resolved.env)`.
  3. Give the redactor secrets `[token, savedBlob]`.
  4. `connect()`.
  5. Log `started …` with `settings: sources`.
  6. Call `saveIfChanged` without blocking startup. When it returns changed names, log INFO
     `saved_settings_written` with `settings: [names]`. A rejection logs WARN `saved_settings_not_written` with a
     value-free reason.

  `dpapi` defaults to `createDpapi({ env, platform: process.platform })`. Saved settings are off when `LOCALAPPDATA`
  is unset **or** the protector is `null` (non-Windows), as contracts C4 states, unless a test injects one. Prerequisite: T011 and T012 verified RED.
  - **Verify GREEN**: the T011 and T012 commands → 0 failures; then `pnpm nx run pdlc:test --output-style=static` passes, coverage floor included

**Checkpoint**: US1 works end to end in tests. An empty-settings start runs from the saved copy.

---

## Phase 4: User Story 2 — A setting the operator types still wins (P1)

**Goal**: a filled-in value always takes effect and replaces the saved one. An invalid one stops the server and
changes nothing.

**Independent Test**: start with saved values plus one different host value. It is used and saved. Clear it and
start again: the new value persists. An invalid host value stops the server, and the file's bytes are unchanged.

### Tests for User Story 2

- [x] T016 [P] [US2] Add precedence rows to `P/tests/unit/saved-settings.test.mjs`:
  - a host value differing from the saved one gives `source: host` and its value;
  - `saveIfChanged` then writes it;
  - a host token equal to the decrypted saved token does not write.
  - **Scenarios covered**: US2-AC1, SC-004
  - **Verify RED**: mutation RED. Temporarily swap the precedence in `resolveSettings` (saved before host) → `node --test --test-name-pattern "precedence" mcp-servers/pdlc/tests/unit/saved-settings.test.mjs` → expected: failing — `source: 'saved' !== 'host'`. Revert.
- [x] T017 [P] [US2] Add startup tests to `P/tests/unit/server-startup.test.mjs`:
  1. With a saved file and an **invalid** host `PDLC_FORGE_URL` (a URL with a path), the server exits 1 naming
     `PDLC_FORGE_URL`.
  2. The file's bytes and mtime are unchanged.
  3. With neither a host value nor a saved value for `PDLC_FORGE_OWNER`, it exits naming it, as today.
  4. A saved `clone_root` that no longer exists makes it exit naming `PDLC_CLONE_ROOT` "(from the saved settings)".
  5. A saved token whose `unprotect` rejects makes it exit naming `PDLC_FORGE_TOKEN` and "the saved copy could not be
     read", with the blob absent from stderr.
  - **Scenarios covered**: US2-AC2, US2-AC3, FR-003, FR-009, edge cases "cannot be read", "clone folder deleted", "all or nothing"
  - **Verify RED**: `node --test --test-name-pattern "host wins|saved copy" mcp-servers/pdlc/tests/unit/server-startup.test.mjs` → expected: failing — missing "(from the saved settings)" / "could not be read" text
  - **Done**: the 2 wording cases failed as expected. The 2 "host wins" cases already passed after T015, because its
    wiring gives precedence and no save after a `ConfigError`; they stay as guards.

### Implementation for User Story 2

- [x] T018 [US2] In `P/src/server.mjs` and `P/src/saved-settings.mjs`:
  - append "(from the saved settings)" to a `ConfigError` whose variable's source is `saved`;
  - add "the saved copy could not be read" when `tokenUnreadable` and the token is missing;
  - guarantee that no save is attempted after any `ConfigError`.

  Prerequisite: T016 and T017 verified RED.
  - **Verify GREEN**: the T016 and T017 commands → 0 failures; then `pnpm nx run pdlc:test --output-style=static` passes

**Checkpoint**: US1 and US2 both work in tests.

---

## Phase 5: Manifest (enables US1 on the host)

- [x] T019 [US1] Update `P/tests/unit/manifest.test.mjs` **at the cause** (the guard's premise changed; it is not
  deleted). It asserts:
  - all four `user_config` entries have `required: false`;
  - `forge_token.sensitive === true` and `clone_root.type === 'directory'` are kept;
  - each description ends "Leave empty to use the value saved by an earlier version.";
  - the `mcp_config.env` wiring is unchanged (contracts C1).
  - **Scenarios covered**: FR-001, C1
  - **Verify RED**: `node --test mcp-servers/pdlc/tests/unit/manifest.test.mjs` → expected: failing — `true !== false` for `forge_url.required`
- [x] T020 [US1] Edit `P/manifest.json`: set the four `required: false`, update the descriptions, and set `version`
  to `0.2.13`. Set `P/package.json` `version` to `0.2.13`. Prerequisite: T019 verified RED.
  - **Verify GREEN**: the T019 command → 0 failures; `pnpm nx run pdlc:lint --output-style=static` passes (`mcpb validate`)

---

## Phase 6: User Story 3 — Know what Claude Desktop really keeps (P2, workstation)

**Goal**: dated measurements replace forum evidence, and the runbook's upgrade steps follow from them.

**Independent Test**: the runbook's "Measured on the host" table has the new rows, with the Claude Desktop version and
date.

- [x] T021 [US3] Build the candidate: `pnpm nx run pdlc:pack`, which gives `pdlc-0.2.13.mcpb` and the skill zip.
  Hand both to the operator. **Done when**: both files exist and `mcpb info` reports `0.2.13`.
  - **Done 2026-12-06** at `ef37483`: the bundled `manifest.json` has `"version": "0.2.13"` and the four settings
    `required: false`, and `src/dpapi.mjs` and `src/saved-settings.mjs` are in the bundle. `mcpb info` prints the
    name and size only (unsigned, as before). sha256 `6f1ae82a…97189f4` (mcpb), `61f92b06…0cb9d` (skill zip).
- [x] T022 [US3] **Workstation (operator)**: run quickstart.md step 1 (install over 0.2.12). Record:
  - each setting kept or not;
  - the token kept or not;
  - enabled or not;
  - whether it was offered as an update;
  - the Claude Desktop version.

  **Done when**: the facts are pasted into this task.
  **Recorded 2026-12-06** (Claude Desktop 18.35363.2): offered as **Update**; log `already exists, preserving settings and removing old version` then `Restoring settings`; all four settings and the token kept; still enabled.
- [x] T023 [US3] **Workstation (operator)**: record what Claude Desktop passes for an empty optional string,
  directory and sensitive setting (research R2), from a temporary diagnostic run or the `started` line's sources.
  **Done when**: recorded here, and C2's list covers it.
  **Recorded 2026-12-06**: Configure saves with all four cleared, and the server reads each as empty (`started`: all four `saved`). C2's list (blank, or a literal `${user_config.*}`) covers it.
- [x] T024 [US3] **Workstation (operator)**: run quickstart.md step 2. Record the actual path of `settings.json`
  (research R1: direct or MSIX-virtualised), and confirm the file holds no plain token. Also run `Get-Acl` on its
  folder and confirm that only the user, `SYSTEM` and `Administrators` have access (FR-005, constitution 1.2.0
  "private to the logged-in OS user"). If any other principal has access, add a fix task here: the server creates
  the folder with an explicit user-only ACL. **Done when**: the path, the `Select-String` result and the ACL are
  recorded.
  **Recorded 2026-12-06**: path `%LOCALAPPDATA%\Packages\Claude_<publisher id>\LocalCache\Local\pdlc\settings.json` (MSIX redirect). Fields as data-model.md; `forge_token` holds only `dpapi` (352 chars); no 40-hex string in the file. ACL, all inherited: user, `SYSTEM`, `Administrators`, plus Claude's package capability SID `S-1-15-3-…` (Windows' own grant to the app over its data; not another user). No fix task.
- [x] T025 [US3] **Workstation (operator)**: run quickstart.md steps 3, 4 and 6:
  - an upgrade with no typing, timed against SC-002 (< 2 min);
  - the host-wins checks;
  - DPAPI cost against R4 (< 3 s).

  **Done when**: the results are recorded. A failure becomes a fix task here, before the docs.
  **Recorded 2026-12-06**: empty settings → all four `saved`, `list_repos` works, no rewrite (SC-001; install-to-`started` about 4 s, SC-002). Host wins: `clone_root: host`, only `["clone_root"]` rewritten; invalid URL → `ERROR` naming `PDLC_FORGE_URL`, no token, nothing saved. DPAPI cost under 1 s (R4). Found: Claude Desktop starts two or three copies at once, so a first save can be written twice (harmless, whole-file replace); a server that fails to start shows in chat as another connector answering (runbook troubleshooting note added).
- [x] T026 [US3] **Workstation (operator)**: run quickstart.md step 5 (uninstall then install). Record the same facts
  as T022. **Done when**: recorded.
  **Recorded 2026-12-06** (18.35363.2): after uninstall and install, all four settings and the token are empty, the extension is enabled, and after a restart `list_repos` works from the saved copy.
- [x] T027 [US3] Add the measured rows (install-over, uninstall-then-install, empty optional values, saved-settings
  path, DPAPI cost), with the version and date, to the "Measured on the host" table in `docs/runbooks/pdlc.md`.
  Keep the existing dated rows. **Done when**: the rows are present and match T022–T026.

---

## Phase 7: User Story 4 — Forget the saved settings (P3)

- [x] T028 [US4] Add a "Remove the saved settings" section to `docs/runbooks/pdlc.md` (FR-013):
  - state that the saved copy outlives an uninstall;
  - give the exact path from T024 and the PowerShell `Remove-Item` line;
  - say that revoking the token on the forge is the real kill switch.

  **Done when**: the section exists and names the measured path.
  **Done 2026-12-06**: "Remove the saved settings" in the runbook, with the measured MSIX path and both locations in one `Remove-Item`.
- [x] T029 [US4] **Workstation (operator)**: run quickstart.md step 7. After removal, a start with empty settings
  stops, naming the first missing setting. **Done when**: recorded here.

  **Recorded 2026-12-06**: removal per the runbook, then a start with empty settings stopped with an `ERROR` naming `PDLC_FORGE_URL`. Settings retyped afterwards.
---

## Phase 8: Polish & cross-cutting

- [x] T030 [P] Confirm the live-forge tier is unaffected. `pdlc:integration-forge` builds its config in-process from
  `PDLC_*` values and never calls `main()`, so saved settings cannot apply to it. On Linux the protector is `null`
  anyway. **Done when**: a code read of `P/tests/integration-forge/*.mjs` confirms that `main()` is never called,
  noted here.
  **Done 2026-12-06**: `grep "main("` over `tests/integration-forge/*.mjs` finds nothing, and none imports `src/server.mjs`.
- [x] T031 [P] Update `docs/runbooks/pdlc.md` install and update sections (sweep hits :64, :95, :96, :102, :124,
  :302–303):
  - the settings are optional after the first install;
  - **upgrade = open the new `.mcpb`**, following T022/T026;
  - the token is held in the extension's setting **and** the server's saved copy (DPAPI, ADR-0008);
  - re-uploading the skill zip stays manual (FR-014);
  - the startup error wording.

  **Done when**: no hit from T001 still states the old procedure.
  **Done 2026-12-06**: token paragraph (saved copy, revocation), install step 2 (first install, then optional; host wins), a "To upgrade" paragraph from T022/T026, the skill stays manual, and the startup-error wording.
- [x] T032 [P] Update `openwiki/invariants/secrets-management.md` (canonical; sweep hit :22): the `pdlc` token's
  storage cell names both at-rest copies, both DPAPI-protected for the user, links ADR-0008, and says the saved copy
  outlives an uninstall. **Done when**: the OKF gate passes.
  **Done 2026-12-06**: the storage cell names both DPAPI copies, links ADR-0008, and says the saved copy outlives an uninstall.
- [x] T033 Refresh `openwiki/runbooks/pdlc.md` (V17; sweep hits :36–37, :69) after T027, T028 and T031:
  `node scripts/wiki-refresh.mjs --diff openwiki/runbooks/pdlc.md`, edit, `--record`. **Done when**: `--stale` prints
  nothing.
  **Done 2026-12-06**: edited and `--record`ed; `--stale` prints nothing.
- [x] T034 [P] Update `mcp-servers/pdlc/README.md`: a settings paragraph (saved copy, precedence, path) and line 35
  (the token also never appears in any file but the saved settings, and only DPAPI-encrypted there). **Done when**:
  the README states contracts C3–C5.
  **Done 2026-12-06**: the token bullet now names the saved settings; a "Saved settings" bullet states C3–C5 (path, precedence, DPAPI, off outside Windows). The manifest's long description now cites constitution 1.2.0 and ADR-0008.
- [x] T035 **Close-out re-search**: re-run T001's searches. Every remaining hit that states current procedure is
  fixed or justified here.
  **Done 2026-12-06**: remaining hits are justified: "Nothing updates itself" (runbook :136, openwiki :70) is still true of the skill zip; `docs/porting/pdlc-core-tools.md:342` O-06 is unchanged (see T001); the 2026-11-25 "Claude Extensions Settings" row is a dated measurement; the `PDLC_FORGE_TOKEN` hits are the live-forge tier (T030) and the settings table.
- [x] T036 Run CI's targets: `pnpm nx run scripts:lint --output-style=static`, `scripts:test`, `pdlc:lint`,
  `pdlc:test`, `pdlc:integration`, plus `node scripts/check-openwiki-okf.mjs` and
  `node scripts/check-topology-scrub.mjs`. **Done when**: all pass, the SKIP count is 0, and the counts are recorded
  here.
  **Done 2026-12-06** (uncached): `scripts:lint` and `pdlc:lint` pass; `pdlc:test` 488 passed, 0 skipped (coverage 99.03 %); `scripts:test` 1773 passed, 0 skipped; `pdlc:integration` 26 passed, 0 skipped; OKF gate and topology scrub exit 0.
- [x] T037 **Record the test count**: `node scripts/backlog.mjs record-tests --spec specs/024-pdlc-settings-survive-upgrade --point close-out`.
  Record the count, the delta and the exit code. It is not from a proposal, so nothing is posted.
  **Done 2026-12-06**: 2176 test declarations, +52 against the merge base `a372c94` (2124); exit 0; not from a proposal, nothing posted.
- [x] T038 **Open the PR** from a real branch (`docs/runbooks/ci.md`):
  1. `git push origin HEAD:024-pdlc-settings-survive-upgrade`
  2. `node scripts/forge-pr.mjs open --head 024-pdlc-settings-survive-upgrade --title "feat(pdlc): settings survive an upgrade (024, constitution 1.2.0, ADR-0008)" --body-file <file>`
  3. `node scripts/ci-status.mjs watch --pr <n>`, until it exits 0
  4. `node scripts/forge-pr.mjs merge <n> --expect-head <full sha>`

  Tick this in the branch's last commit, with the branch and PR number. CI evidence goes in the PR's closing
  comment, not here.

  **Opened 2026-12-07**: branch `024-pdlc-settings-survive-upgrade`, PR #137. CI evidence in the PR's closing comment.
---

## Dependencies & Execution Order

- **Phase 1** (T001–T003) → **Phase 2** (T004–T009) blocks everything.
- **US1** (T010–T015) → **US2** (T016–T018). US2 extends US1's files and its precedence rides on US1's wiring.
- **Manifest** (T019–T020) can run after Phase 2, in parallel with US1 and US2, but it must land before T021.
- **US3** (T021–T027) needs US1, US2 and the manifest built. T022–T026 are operator steps on the workstation.
- **US4** (T028–T029): T028 needs T024's path. T029 needs T028.
- **Polish**: T031 needs T022/T026. T033 needs T027, T028 and T031. T036 → T037 → T038 last.

## Parallel Opportunities

- Phase 2: T004, T006 and T008 are tests in three different files.
- US1 tests: T010, T011, T012 and T013 are four files (T010 shares its file with T008, which is already written).
- Polish: T030, T031, T032 and T034.

## Parallel Example: User Story 1

```bash
node --test --test-name-pattern "saveIfChanged" mcp-servers/pdlc/tests/unit/saved-settings.test.mjs
node --test --test-name-pattern "saved settings" mcp-servers/pdlc/tests/unit/server-startup.test.mjs
node --test --test-name-pattern "saved settings" mcp-servers/pdlc/tests/unit/secret-sinks.test.mjs
node --test mcp-servers/pdlc/tests/integration/saved-settings.integration.test.mjs
```

## Implementation Strategy

- **MVP** = Phases 1–5, which give US1, US2 and the manifest. In CI-tested code, an upgrade then needs no typing.
- Then **US3** on the workstation. Its measurements decide the runbook's wording (T031). A measurement that contradicts
  the design (for example, the saved file not surviving) becomes a fix task in T025 before any docs are written.
- **US4** and **Polish** close the feature, with the PR last.
