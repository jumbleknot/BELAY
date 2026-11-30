# Quickstart: validating feature 022

1. `node mcp-servers/pdlc/scripts/contract-manifest.mjs --check` exits 0.
2. Append a blank line to `scripts/lib/proposal-marker.mjs`; `pnpm nx run pdlc:test --output-style=static` fails in
   `contract-manifest.test.mjs` (not from cache), naming the file and the `--write` command. Revert.
3. After merge and install of 0.2.10, `check_setup` on BELAY reports nine files in step and no warning.
