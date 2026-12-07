# Quickstart: validating feature 024

## In the dev container or CI (gating)

```bash
pnpm nx run pdlc:lint --output-style=static          # manifest validates with the four settings optional
pnpm nx run pdlc:test --output-style=static          # unit + contract: resolution, precedence, sinks, manifest
pnpm nx run pdlc:integration --output-style=static   # real file system: atomic replace, two concurrent savers
```

Expected:

- Every test passes, and the SKIP count is 0.
- `config-sources` covers each row of [the resolution table](data-model.md#resolution-per-setting-at-startup).
- `secret-sinks` shows the canary token and its `dpapi` blob absent from every stderr line, result and argv,
  including the PowerShell argv.
- The `server-startup` tests run with `LOCALAPPDATA` set to a temp folder, so a saved file on the test machine can
  never leak in.

## On the workstation (measurements, recorded in the runbook)

Prerequisites:

- A build of this branch: `pnpm nx run pdlc:pack`, giving `pdlc-0.2.13.mcpb`.
- The currently installed release, configured.

1. **Install over (US3, R9)**. Install `pdlc-0.2.13.mcpb` over the installed version without uninstalling. In the
   Extensions page, note:
   - which settings are still filled;
   - whether the token is;
   - whether the extension is enabled;
   - whether the dialog said "update".
2. **First save (US1)**:
   1. Fill in any setting that is empty.
   2. Start a plain chat and call `list_repos`.
   3. In `main.log`, the `started pdlc 0.2.13` line shows `settings` sources.
   4. Find `settings.json`: first under `%LOCALAPPDATA%\pdlc\`, otherwise under
      `%LOCALAPPDATA%\Packages\*Claude*\LocalCache\Local\pdlc\`. Record the actual path.
   5. Confirm the file holds no plain token: `Select-String -SimpleMatch '<first 8 chars of token>'` finds nothing.
3. **Upgrade with no typing (US1, SC-001/002)**:
   1. Clear all four settings, or uninstall and install a second build (`0.2.14-test`, `pack` with a bumped
      version).
   2. Restart Claude Desktop.
   3. `list_repos` works, and the `started` line shows every source `saved`.
   4. Time it from download to a working `list_repos`.
4. **Host wins (US2)**:
   1. Type a different, existing clone folder and restart. The line shows `clone_root: host`, and `settings.json`
      has the new path.
   2. Clear it and restart. The new path is still used.
   3. Type an invalid URL and restart. The server stops, naming `PDLC_FORGE_URL`, and `settings.json` is unchanged
      (compare `LastWriteTime`).
5. **Uninstall then install (US3)**: record the same facts as step 1.
6. **Cost (R4)**: in `main.log`, compare the timestamp of the startup with a saved token against one where the
   settings are typed in.
7. **Forget (US4)**: follow the runbook's removal steps and restart with empty settings. The server stops, naming the
   first missing setting.

Record the results in the "Measured on the host" table of `docs/runbooks/pdlc.md`, with the Claude Desktop version
and date. Then refresh `openwiki/runbooks/pdlc.md`.
