# Contract: saved settings and the extension's settings form

Feature 024. This contract is external: an operator, a later server version and the runbook all rely on it.

## C1 — Manifest `user_config`

- `forge_url`, `forge_owner`, `forge_token`, `clone_root` keep their keys, titles and types. `forge_token` keeps
  `"sensitive": true`, and `clone_root` keeps `"type": "directory"`.
- All four change to `"required": false`. Each description ends: "Leave empty to use the value saved by an earlier
  version."
- `server.mcp_config.env` is unchanged: `PDLC_FORGE_URL`, `PDLC_FORGE_OWNER`, `PDLC_FORGE_TOKEN` and
  `PDLC_CLONE_ROOT` map to `${user_config.<key>}`.
- `name` stays `pdlc`, so Claude Desktop sees the new build as the same extension.

## C2 — Empty means

A host value is **empty** when it is unset, empty or whitespace-only, or when it is exactly the literal
`${user_config.<key>}` (research R2).

## C3 — Precedence

A non-empty host value always wins and replaces the saved one. An empty host value uses the saved one. When neither
exists, startup stops with `<NAME> is not set; set it in the extension's settings`, and exits with code 1 as today.

## C4 — The file

- **Path**: `%LOCALAPPDATA%\pdlc\settings.json`. Saved settings are off when `LOCALAPPDATA` is unset or not
  absolute, or when no protector is available (non-Windows).
- **Write allowlist**: the server writes only this path and its `settings.json.<pid>-<rand>.tmp` siblings, checked
  in code before any write (FR-008).
- **Shape**: as in [data-model.md](../data-model.md#saved-settings-file), `format: 1`.
- **The token is stored only as** `forge_token.dpapi`: DPAPI `CurrentUser`, entropy `pdlc-saved-settings-v1`,
  base64-encoded.
- **Removal**: deleting the `pdlc` folder forgets everything. The next start then needs the settings filled in. The
  runbook gives the exact path as measured (research R1).

## C5 — Never

- The plain token or its `dpapi` blob never appears in:
  - argv (of any process, PowerShell included);
  - a log or audit line;
  - a tool result, an error message, or the pane;
  - any file other than `settings.json`.
- The token reaches PowerShell only on stdin, and comes back only on stdout.
- The server never writes the file after a failed validation, and never writes it when nothing changed.

## C6 — Startup log

The `started …` INFO line carries `settings: {forge_url, forge_owner, forge_token, clone_root}`, and each value is
`"host"` or `"saved"`. A save that changed something is one INFO line, `saved_settings_written`, naming the changed
settings (never their values): a configuration change, per the constitution's Audit Logging. A failed save is one
WARN line, `saved_settings_not_written`, with a reason that holds no value.
