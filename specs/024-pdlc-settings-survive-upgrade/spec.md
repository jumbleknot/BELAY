# Feature Specification: pdlc settings survive an upgrade

**Feature Branch**: `024-pdlc-settings-survive-upgrade`

**Created**: 2026-12-06

**Status**: Draft

**Input**: User description: "pdlc extension settings survive an upgrade: the pdlc server persists its four settings (forge URL, owner, token, clone folder) outside the extension folder so installing a newer pdlc .mcpb over an older one needs no retyping. The token is encrypted at rest with Windows DPAPI for the current user via the built-in powershell.exe (no new dependency). The manifest's user_config entries become optional; a filled-in setting overrides the saved one and is saved, an empty one falls back to the saved file; a missing value after both still stops startup naming it. Never write the token to argv, logs or results. Also measure and record what Claude Desktop actually keeps when a newer .mcpb is installed over an older one. The skill zip re-upload stays manual (out of scope)."

## Background

The operator installs the `pdlc` extension in Claude Desktop from a `pdlc-<version>.mcpb` file, then fills in four
settings: the forge URL, the forge owner, the dedicated `pdlc` token and the clone folder. Claude Desktop holds the
settings, the token encrypted under a key Windows DPAPI protects for the user (measured 2026-11-25, runbook "Measured on
the host"). Every merge that changes the server means a new `.mcpb`. Today the operator uninstalls the old extension,
installs the new one and types all four settings again. That includes fetching the token from wherever it is kept,
since a forge token cannot be shown again after it is created.

No Anthropic documentation says whether Claude Desktop keeps an extension's settings when a newer `.mcpb` with the same
name is installed over an older one. One public report says reinstalling drops them. The server therefore keeps its own
copy of the settings, so an upgrade never depends on what the host keeps. The operator chose this approach on
2026-12-06 over a self-updating launcher, which would download and run code and would need a structural decision and an
ADR.

The constitution (§ Operator-Tool MCP Servers, "Narrowest-scope credential") says the server's credential "is
configured through the launching host's settings or environment … and never appears in argv, results, logs or files
the server writes". Keeping the token across an upgrade without the host's help conflicts with that wording. See FR-006.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Upgrade without retyping anything (Priority: P1)

The operator downloads a newer `pdlc-<version>.mcpb` from the release page and installs it over the one already
installed. They don't type the forge URL, the owner, the token or the clone folder again. On its first start the new
version works against the same forge, owner and clone folder as before.

**Why this priority**: This is the whole point of the feature. Each upgrade now costs a reinstall and a hunt for the
token.

**Independent Test**: Install version N and fill in all four settings. Install version N+1 so that Claude Desktop shows
the settings empty, either because it dropped them or because the operator cleared them. Start a chat and call
`list_repos`. It lists the owner's repositories, and the pane footer shows version N+1.

**Acceptance Scenarios**:

1. **Given** version N started once with all four settings filled in, **When** version N+1 starts with every setting
   empty, **Then** it starts with the four values version N used, and `list_repos` succeeds.
2. **Given** version N+1 started from the saved values, **When** the audit and startup lines in the host's log are
   searched for the token, **Then** the token appears nowhere, and no tool result contains it.
3. **Given** the host kept the settings across the upgrade, **When** version N+1 starts, **Then** it uses them as it
   does today. The saved copy is used only for a setting that is empty.

---

### User Story 2 - A setting the operator types still wins (Priority: P1)

The operator replaces the token because it was rotated or revoked, or moves the clone folder. They type the new value
into the extension's settings. The server uses the new value and saves it in place of the old one, so the next upgrade
carries the new value forward, not the stale one.

**Why this priority**: Without it, a saved value could quietly override what the operator just typed, or an upgrade
could bring back a revoked token. Both would make the feature unsafe to ship.

**Independent Test**: Start with saved values. Type a different clone folder into the settings and restart. The server
uses the new folder. Clear the setting and restart again. The server still uses the new folder, not the original one.

**Acceptance Scenarios**:

1. **Given** saved values exist, **When** the operator fills in a setting with a different valid value, **Then** the
   server uses the typed value and saves it in place of the earlier one.
2. **Given** the operator fills in a setting with an invalid value (a URL with a path, a folder that does not exist),
   **When** the server starts, **Then** it stops with the same error as today, naming the setting, and falls back to
   nothing. The saved values stay as they were.
3. **Given** a value is neither filled in nor saved, **When** the server starts, **Then** it stops with an error naming
   that setting, as it does today.

---

### User Story 3 - Know what Claude Desktop really keeps (Priority: P2)

The operator and future maintainers know from a measurement, not a forum post, what Claude Desktop keeps when a newer
`.mcpb` is installed over an older one: each of the four settings, including the sensitive token, and whether the
extension stays enabled. The runbook's upgrade steps follow from that measurement.

**Why this priority**: It decides whether the upgrade procedure can say "just open the new file". It also tells a
future maintainer whether the saved copy is still needed if Claude Desktop changes. The feature works without it,
because the saved copy is used either way.

**Independent Test**: The runbook's "Measured on the host" table has a row for upgrade-in-place with the Claude Desktop
version and date of the measurement, and the upgrade steps match it.

**Acceptance Scenarios**:

1. **Given** a throwaway extension, or `pdlc` itself, installed with all settings filled in, **When** a newer version
   with the same name is installed over it without uninstalling, **Then** the runbook records which settings survived,
   whether the token survived, whether the extension stayed enabled, and whether Claude Desktop offered the install as
   an update.
2. **Given** the same setup, **When** the extension is uninstalled and installed again, **Then** the runbook records the
   same facts for that path.

---

### User Story 4 - Forget the saved settings (Priority: P3)

The operator retires the workstation, hands it over or revokes the token for good. They can remove every saved setting
using steps the runbook gives, and afterwards no copy of the token remains outside Claude Desktop.

**Why this priority**: The saved copy outlives an uninstall by design. Without documented removal steps, a token would
stay on disk after the operator believes the extension is gone.

**Independent Test**: Follow the runbook's removal steps, restart with empty settings, and the server stops naming
every missing setting.

**Acceptance Scenarios**:

1. **Given** saved settings exist, **When** the operator follows the runbook's removal steps, **Then** no saved setting
   remains, and the next start with empty settings stops naming each missing setting.

---

### Edge Cases

- **The saved token cannot be read**: for example, a different Windows user starts it, or the profile was copied to
  another machine, so the token does not decrypt. The server treats the token as missing, stops naming the setting and
  saying that the saved copy could not be read, and never prints the stored form.
- **The saved file is damaged or partly written**: the server treats each unreadable value as missing. It never starts
  with a half-read value. Writes replace the file whole, so a crash mid-save leaves either the old file or the new one.
- **The pane process and the model process start at the same moment** (two server processes, measured): both may save
  the same values. Concurrent saves must not corrupt the file, and the last write wins with the same content.
- **Validation is all or nothing**: nothing is saved unless all four values pass validation. A run that fails never
  replaces good saved values.
- **A revoked token is saved**: the server starts, and the forge refuses calls as it does today. The operator types the
  new token (User Story 2), which replaces the saved one.
- **Settings saved by an older version that predates this feature**: there are none. The first version with this
  feature saves on its first successful start with the host's values, so that version itself still needs the settings
  filled in once.
- **The clone folder was saved but has since been deleted**: the server stops with today's error, naming the setting.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The extension's four settings MUST be optional in the host's settings form, so that the host does not
  keep the extension switched off while one is empty. They keep their names, titles and the token's `sensitive` flag.
- **FR-002**: At startup, for each setting, the server MUST use the host's value when it is non-empty, otherwise the
  saved value. If neither exists, it MUST stop with an error naming the setting, as today.
- **FR-003**: Every value, from either source, MUST pass today's validation (URL root with no userinfo or path, owner
  characters, absolute existing clone folder). A host value that fails MUST stop the server and MUST NOT fall back to
  the saved value.
- **FR-004**: After all four values pass validation, the server MUST save them, replacing the earlier saved set. It
  MUST write only when a value changed, and MUST NOT save after a failed validation.
- **FR-005**: The saved settings MUST live outside the extension's install folder, in a place that an uninstall, a
  reinstall or an upgrade of the extension does not remove, and that is private to the logged-in Windows user.
- **FR-006**: The token MUST be kept across an upgrade without ever being stored in plain text, and MUST be readable
  only by the same Windows user on the same machine. The server saves it in its saved settings, encrypted for the
  current Windows user with the operating system's user-scoped data protection (Windows DPAPI), as Claude Desktop's
  own store already is. The constitution's operator-tool credential rule is amended (MINOR) in this feature to allow
  exactly this one file, and an ADR records the decision (operator decision, 2026-12-06).
- **FR-007**: The token MUST NOT appear in argv, environment variables passed to children other than today's `GIT_CONFIG_*`
  route, logs, audit lines, tool results, error messages or the pane. Nor may any encrypted or encoded form of it
  appear in those places.
- **FR-008**: Every saved-settings write MUST be on the server's write allowlist (constitution, "Write allowlist"), and
  saving MUST NOT change any file other than the saved settings.
- **FR-009**: A saved setting that cannot be read or decrypted MUST be treated as missing. The startup error MUST say
  that the saved copy could not be read, MUST name the setting, and MUST NOT include the value or its stored form.
- **FR-010**: Saving MUST be safe when two server processes start together. A reader MUST never see a partly written
  file.
- **FR-011**: The startup log line MUST say, for each setting, whether its value came from the host or from the saved
  copy, without the value.
- **FR-012**: The runbook MUST record the measured behaviour of Claude Desktop for install-over and for
  uninstall-then-install (each setting, the token, enabled state, whether it is offered as an update), with the Claude
  Desktop version and date. Its upgrade steps MUST follow from that measurement.
- **FR-013**: The runbook MUST give steps to remove the saved settings, and MUST state that the saved copy outlives an
  uninstall.
- **FR-014**: Re-uploading the skill zip stays a manual step and is out of scope. The runbook MUST say so next to the
  upgrade steps.

### Key Entities

- **Setting**: one of the four values the server needs. It has a name (the `PDLC_*` variable), a source (host or
  saved), and a sensitivity (only the token is sensitive).
- **Saved settings**: the server's own copy of the last set of four values that all passed validation. It is private to
  the Windows user, outside the extension's folder, and replaced as a whole.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Upgrading `pdlc` takes no typing: the operator installs the new file, and the first tool call succeeds
  with zero settings entered.
- **SC-002**: An upgrade takes under 2 minutes from downloading the release to a working `list_repos`. Today it means
  uninstalling, reinstalling, finding the token and typing four values.
- **SC-003**: The token appears in plain text in 0 files on disk outside Claude Desktop's own encrypted store, and in 0
  log lines, tool results or error messages, checked by searching after an upgrade.
- **SC-004**: A value the operator types always takes effect on the next start: 0 cases where a saved value overrides
  a filled-in setting.
- **SC-005**: The runbook's upgrade steps are backed by a dated measurement on the operator's Claude Desktop version.

## Assumptions

- The workstation is Windows, the only platform the manifest supports, with one operator under one Windows user. The
  saved copy is per user and per machine.
- The built-in Windows PowerShell 5.1, which the server already requires, is enough to protect the token for the
  current user. No new dependency, and none with an install script.
- The Microsoft Store build of Claude Desktop may redirect the server's view of per-user folders (its data folder is
  `%LOCALAPPDATA%\Claude-Data`). The plan measures where a save actually lands and that it survives an upgrade.
- The first version that has this feature still needs its settings filled in once (or kept by the host). Every later
  upgrade needs none.
- Changing the four settings from required to optional changes the manifest. Version N+1 reads the same `PDLC_*`
  names, so the external contract of the variable names is unchanged.
- A self-updating launcher and automatic download of releases are out of scope (operator decision, 2026-12-06), and so
  is re-uploading the skill zip.
