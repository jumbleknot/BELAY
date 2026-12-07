# ADR-0008: The `pdlc` server keeps its settings, token included, across an upgrade in one DPAPI-protected file

- **Status:** Accepted
- **Date:** 2026-12-06
- **Approved by:** the maintainer, 2026-12-06, in a Claude Code session. They asked that the `pdlc` extension be
  upgradable "without having to uninstall, reinstall, and reconfigure (including typing access token)". They chose
  "option 1" (the server keeps its own copy of its settings) over a self-updating launcher. When asked how the token
  should survive, given the constitution's credential rule, they answered "A, amend the constitution"
- **Related:** amends constitution 1.1.0 → 1.2.0 (§ Operator-Tool MCP Servers, "Narrowest-scope credential" and the
  new "Saved settings across an upgrade"); [ADR-0005](ADR-0005-operator-tool-mcp-servers.md) (the class) and
  [ADR-0006](ADR-0006-pdlc-spec-intake.md) (the token's scopes) stand unchanged;
  [feature 024](../../specs/024-pdlc-settings-survive-upgrade/spec.md)

## Context

The `pdlc` extension takes four settings from Claude Desktop's extension settings form:

- the forge URL;
- the forge owner;
- the dedicated `pdlc` token;
- the clone folder.

Claude Desktop stores the token encrypted under a key Windows DPAPI protects for the user (measured 2026-11-25).
Every server change ships as a new `.mcpb`. No Anthropic documentation says whether installing a newer `.mcpb` over
an older one keeps the settings, and a public report says a reinstall drops them. In practice the operator uninstalls,
reinstalls and types all four again. That includes a token the forge cannot show twice.

The constitution's operator-tool credential rule said the credential is configured through the host's settings or
environment and "never appears in … files the server writes". So the server could not keep the token across an
upgrade itself.

## Decision

**The `pdlc` server keeps its four settings in one saved-settings file of its own:**

- outside the extension's install folder;
- private to the Windows user;
- replaced whole on each save.

The token in that file is encrypted with Windows DPAPI in `CurrentUser` scope, through the built-in Windows
PowerShell the server already requires. No new dependency is added. A value set in Claude Desktop always wins and
replaces the saved one. An empty setting falls back to the saved copy. The four manifest settings become optional, so
the host no longer keeps the extension switched off while one is empty.

**The constitution is amended (MINOR, 1.1.0 → 1.2.0)** to allow exactly this one file for operator-tool MCP servers,
as the stated exception to Data Protection's Secrets Management and Encryption at Rest for that class.

Alternatives considered:

- **A thin launcher that downloads and runs new server versions** (a `self_update` tool). Rejected by the maintainer
  for now. It downloads and runs code, which is a supply-chain decision of its own. The skill zip would still need
  re-uploading.
- **Windows Credential Manager for the token.** Not taken. It is closer to the constitution's "dedicated secret
  management tool" wording. But it gives the same protection (user-scoped, DPAPI-backed) with more code, and still
  needed an amendment.
- **Save only the three non-secret settings.** Rejected by the maintainer. The token is the part the operator most
  needed not to retype.
- **Rely on Claude Desktop keeping the settings.** Not taken. That behavior is undocumented and reported to fail.
  Feature 024 measures it, and the runbook records the result, but the server does not depend on it.

## Consequences

- **A second at-rest copy of the `pdlc` token exists**, protected exactly like Claude Desktop's own copy. Anything
  running as the operator's Windows user can decrypt either copy, so the exposure to that user is unchanged. The
  copy **outlives an uninstall** by design. The runbook gives the steps to remove it, and revoking the token on the
  forge remains the real kill switch.
- **The server gains a write** (the saved-settings file) on its write allowlist. Startup logs say where each value
  came from, never the value itself.
- **The manifest's four settings become optional.** The `PDLC_*` variable names, an external contract, are unchanged.
- **Every operator-tool MCP server may now do the same,** within the amended rule: one file, user-private, outside
  the install folder, credential under OS user-scoped protection, host value wins, removal documented.
- **The first version with this feature still needs its settings once.** Every upgrade after it needs none. Only
  the skill zip's re-upload stays manual.
