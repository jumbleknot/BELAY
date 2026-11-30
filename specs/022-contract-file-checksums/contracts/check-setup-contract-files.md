# Contract: `check_setup` contract files (amending 014 `tools.md` and 020)

- **Output** adds `contract_files` (data-model ContractFilesReport), always present.
- When `missing`, `out_of_step` or `unchecked` is non-empty, `warnings` gains
  `{ code: 'contract_files_out_of_step', message }` naming them and saying: copy BELAY's current file to the same path.
- `ok` is unchanged by either.
- Regenerating the list: `node mcp-servers/pdlc/scripts/contract-manifest.mjs --write`; `--check` exits 1 when stale.
