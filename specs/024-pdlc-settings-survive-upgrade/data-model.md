# Data model: pdlc settings survive an upgrade

## Setting

One of the four values the server needs. The `PDLC_*` names are an external contract with `manifest.json`, and they
are unchanged.

| Name | Manifest key | Sensitive | Validation (unchanged, `config.mjs`) |
| --- | --- | --- | --- |
| `PDLC_FORGE_URL` | `forge_url` | no | http(s) URL, forge root only, no userinfo/path/query/fragment |
| `PDLC_FORGE_OWNER` | `forge_owner` | no | `^[A-Za-z0-9][A-Za-z0-9_.-]*$` |
| `PDLC_FORGE_TOKEN` | `forge_token` | **yes** | non-empty |
| `PDLC_CLONE_ROOT` | `clone_root` | no | absolute path to an existing directory |

**Source** of each resolved value: `host` (Claude Desktop's setting, non-empty after normalisation, research R2) or
`saved` (the saved settings file). There is no third source.

### Resolution (per setting, at startup)

```text
host value non-empty?  ── yes ──▶ use host value          (source = host)
        │ no
saved value readable?  ── yes ──▶ use saved value         (source = saved)
        │ no
stop: "<NAME> is not set; set it in the extension's settings"
      (+ "the saved copy could not be read" when a saved token failed to decrypt)
```

All four resolved values then pass `loadConfig` together. When validation fails, the server stops and saves nothing.

## Saved settings (file)

`%LOCALAPPDATA%\pdlc\settings.json`, UTF-8 JSON, replaced as a whole (tmp file + rename). It is off when `LOCALAPPDATA`
is unset or no protector is available (research R1).

```json
{
  "format": 1,
  "forge_url": "http://<forge host>:3000",
  "forge_owner": "<owner>",
  "clone_root": "C:\\Users\\<user>\\pdlc-clones",
  "forge_token": { "dpapi": "<base64 DPAPI blob, CurrentUser, entropy pdlc-saved-settings-v1>" },
  "saved_by": "0.2.13"
}
```

| Field | Rule |
| --- | --- |
| `format` | `1`. A file with any other value is treated as absent (every value missing), so a later format change never misreads an old file |
| `forge_url`, `forge_owner`, `clone_root` | plain strings, exactly the validated values last used |
| `forge_token.dpapi` | base64 of the DPAPI blob. Never the plain token, a hash of it, or any other form |
| `saved_by` | the server version that wrote it (diagnostic only; never read for decisions) |

**Reading.** An unreadable, non-JSON or wrong-`format` file makes every value missing. A missing or non-string field
makes that one value missing. A `dpapi` that fails to decrypt makes the token missing, and the server records
`tokenUnreadable` for the error message.

**Writing.** This happens only after all four values validate, only when at least one value differs from what was
read, and only after the transport has connected. The writer refuses any target but this path and its tmp siblings
(FR-008). A successful write is one INFO line, `saved_settings_written`, naming the changed settings. A write failure
is a WARN log line, never a stop.

The functions are split so that file I/O never touches the protector:

- `readSavedRecord` / `writeSaved`: file only.
- `readSaved` / `buildRecord`: record plus protector.
- `saveIfChanged`: decides whether to write.

### State transitions

```text
(no file) ──first valid start with host values──▶ saved(v1)
saved(v1) ──start, host empty──▶ saved(v1)                 (read only)
saved(v1) ──start, host gives v2 (valid)──▶ saved(v2)       (overwrite)
saved(v1) ──start, host gives invalid──▶ saved(v1)          (server stops; file untouched)
saved(*)  ──operator deletes folder (runbook)──▶ (no file)
```

## Startup log line (FR-011)

The existing `started pdlc <version> for owner <owner>` INFO line gains a `settings` field. It names each value's
source and never the value itself:

```json
{"level":"INFO","service":"pdlc","message":"started pdlc 0.2.13 for owner operator",
 "settings":{"forge_url":"saved","forge_owner":"saved","forge_token":"saved","clone_root":"host"}}
```
