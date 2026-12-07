# Research: pdlc settings survive an upgrade

Feature 024. Each entry gives the decision, its rationale, and the alternatives considered. Items marked
**(measure)** are settled on the workstation during implementation and recorded in the runbook's "Measured on the
host" table. The design works whatever they show, so none of them blocks planning.

## R1 — Where the saved settings live

- **Decision**: `%LOCALAPPDATA%\pdlc\settings.json`, from the `LOCALAPPDATA` variable the server inherits. When
  `LOCALAPPDATA` is unset or not absolute, **or** no protector is available (any non-Windows platform: the dev
  container, CI), saved settings are **off**. The server neither reads nor writes them, and behaves exactly as
  today.
- **Rationale**: `LOCALAPPDATA` is per user and per machine (it does not roam), which matches the DPAPI scope in R3.
  It is outside the extension's install folder, which an upgrade replaces. It needs no setting of its own, so it
  cannot depend on the clone folder it stores. Turning the feature off where the variable is missing keeps every
  existing test and dev run unchanged. The manifest supports only `win32`.
- **(measure)** The Microsoft Store (MSIX) build may virtualise a packaged process's writes under `%LOCALAPPDATA%` into
  `%LOCALAPPDATA%\Packages\<package>\LocalCache\Local\…`. The server's own stderr already lands in
  `%LOCALAPPDATA%\Claude\logs`, and its data folder is `%LOCALAPPDATA%\Claude-Data`. Implementation measures where
  `pdlc\settings.json` actually appears, and records that path for the removal steps. Both places survive an
  extension upgrade. Only uninstalling Claude Desktop itself could remove a virtualised copy, and that only means
  typing the settings once more.
- **Alternatives**: the clone folder (it is one of the settings, so it cannot be found without them); the extension's
  install folder (an upgrade replaces it); `%APPDATA%` (it roams, but a DPAPI `CurrentUser` blob is bound to the
  machine's user key, and roaming adds nothing); a new `PDLC_SETTINGS_DIR` setting (one more thing to configure, which
  defeats the purpose).

## R2 — What the server sees for an optional setting left empty

- **Decision**: treat each of these as empty:
  - an unset variable;
  - an empty or whitespace-only value;
  - the literal unsubstituted placeholder `${user_config.<key>}`.
- **Rationale**: the mcpb tooling does not say how a host substitutes an optional `user_config` the user left empty.
  Some hosts pass the literal `${user_config.x}`. Accepting all three forms is harmless, because the placeholder is
  never a valid value of any setting.
- **(measure)** What Claude Desktop passes for an empty optional string, directory and sensitive setting. The runbook
  records it.

## R3 — Encrypting the token: Windows DPAPI through the built-in Windows PowerShell

- **Decision**:
  - Use `System.Security.Cryptography.ProtectedData` with `DataProtectionScope.CurrentUser` and a fixed entropy string
    (`pdlc-saved-settings-v1`), so a blob from another program does not decrypt as ours by accident.
  - Run it in **Windows PowerShell 5.1** at its absolute path, `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`,
    never found through `PATH`, with `-NoProfile -NonInteractive -EncodedCommand <constant script>`.
  - The plain token goes **in on stdin** for protect and comes **out on stdout** for unprotect. It is never in argv or
    the environment. The blob travels as base64 in the other direction.
  - The child gets a minimal environment (`SystemRoot`, `USERPROFILE`, `LOCALAPPDATA`, `TEMP`) and a 30-second
    timeout.
- **Rationale**:
  - DPAPI is what the operator chose, and what Claude Desktop's own store already uses.
  - Windows PowerShell 5.1 is part of Windows, and the server already requires it. `ProtectedData` is in
    `System.Security.dll`, which 5.1 loads with `Add-Type -AssemblyName System.Security`.
  - The absolute path defeats a planted `powershell.exe` earlier on `PATH`.
  - The script is a constant, so `-EncodedCommand` carries no data and needs no quoting.
- **Alternatives**:
  - `ConvertFrom-SecureString`: also DPAPI, but its argv or pipeline forms risk exposing the plain text, and it adds
    no entropy.
  - `pwsh` 7: not always installed, and `ProtectedData` there depends on the build.
  - A native Node addon such as `win-dpapi`: it has an install script, which would be a structural decision under
    AGENTS.md. Rejected.
  - Credential Manager: see ADR-0008.

## R4 — Deciding whether to save, given one PowerShell start per run

- **Decision**:
  - A DPAPI blob is randomised, so two blobs cannot be compared. Each value therefore comes from one of two places:
    - **When the host gives a token**: read the saved file. If a saved token exists, unprotect it and compare. Only if
      any value differs, protect the host token and write the file.
    - **When the host gives none**: unprotect the saved token and use it.
  - Each startup costs at most one unprotect and at most one protect.
  - Saving happens **after** the transport connects, so it does not delay the server's readiness. A failed save logs
    one WARN line (`saved_settings_not_written`, with no value) and never stops the server.
  - **Loading** (the fallback) happens before connecting, because the server cannot start without the values.
- **Rationale**: this keeps the "write only when changed" rule (FR-004). It also avoids writing on every start from
  the two server processes Claude Desktop runs.
- **(measure)** The cost of one PowerShell DPAPI call on the workstation. Expected under 1 s. If it costs over 3 s,
  revisit with a cached non-secret fingerprint of the host value. Do not do that pre-emptively, because any
  fingerprint of the token is another form of it (FR-007).
- **Alternatives**:
  - Always re-protect and write on every start: two writers each time, for nothing.
  - Store a SHA-256 of the token to detect a change: it is a derived form of the credential, which the amended rule
    does not allow.

## R5 — Atomic, concurrent-safe writes

- **Decision**:
  - Write to `settings.json.<pid>-<random>.tmp` in the same folder, then `rename` over `settings.json`. On
    `EPERM`/`EBUSY` (Windows, while another process has it open), retry up to 5 times, 50 ms apart.
  - Create the folder with `mkdir -p` only if it is missing.
  - The file is replaced as a whole, and a reader reads the whole file. A tmp file left by a crash is ignored, and the
    next successful save deletes stale `*.tmp` files older than an hour in that folder.
- **Rationale**:
  - This is the same tmp-then-rename pattern the server already uses for drafts and spec state.
  - Two processes saving the same values both produce identical content, so last-writer-wins is correct.
- **Alternatives**: a lock file (stale locks after a crash; overkill for identical writes).

## R6 — What the file must never hold, and how that is tested

- **Decision**:
  - The file holds the three non-secret values in plain text, plus the token as `{"dpapi": "<base64>"}`. It holds
    nothing else derived from the token.
  - The redactor gets both the plain token and the base64 blob as secrets, so neither can reach a log line or result
    (FR-007).
  - The secret-sink sweep extends to startup from saved settings.
- **Rationale**: FR-007 and the amended constitution: "neither the credential nor its encrypted form" may appear in
  argv, results or logs.

## R7 — Validation and precedence

- **Decision**:
  - For each setting, the host's value wins if it is non-empty after R2's normalisation; otherwise the saved value is
    used.
  - The combined set goes through today's `loadConfig` unchanged, so every rule (URL root, userinfo, owner
    characters, absolute existing folder) applies to both sources.
  - A host value that fails validation stops the server with today's message. There is no silent fallback (FR-003),
    and nothing is saved.
  - A saved value that fails (for example, a deleted clone folder) stops the server too. Its message names the
    setting and adds "(from the saved settings)".
  - A token that does not decrypt is treated as missing, with the error naming `PDLC_FORGE_TOKEN` and "the saved copy
    could not be read" (FR-009).
- **Rationale**: one validation path, and the precedence rule tested once.

## R8 — Manifest changes

- **Decision**:
  - The four `user_config` entries change to `"required": false`. Titles, types and `sensitive` stay.
  - Each description gains: "Leave empty to use the value saved by an earlier version."
  - The server version bumps to `0.2.13`.
  - `manifest.test.mjs` is updated at the cause: it asserts `required: false`, `sensitive` kept, and the
    `${user_config.*}` env wiring unchanged.
- **Rationale**: a required empty setting keeps the extension switched off (reported in claude-code #111678), and
  then the saved copy never gets a chance to load.

## R9 — Measuring Claude Desktop's upgrade behaviour (User Story 3)

- **Decision**:
  - On the workstation, install the current release with all four settings filled in. Install the new build over it
    without uninstalling, and record:
    - whether each setting survived;
    - whether the token survived;
    - whether the extension stayed enabled;
    - whether it was offered as an update.
  - Then uninstall and install again, and record the same facts.
  - Repeat the install-over once more, between two builds that both have this feature, to confirm SC-001.
  - Record the Claude Desktop version and the date in the runbook's "Measured on the host" table.
- **Rationale**: this replaces the forum evidence with a measurement, and gives the runbook's upgrade steps a source.
