# Quickstart: The `pdlc` Desktop route recognises a stage hook by its role

## Before merge (gates)

```bash
pnpm nx run pdlc:lint --output-style=static
pnpm nx run pdlc:test --output-style=static        # new MCM-like and near-miss cases pass; the existing suite is unchanged
pnpm nx run pdlc:integration --output-style=static
node scripts/wiki-refresh.mjs --stale               # no stale page
```

## After merge (operator, SC-003)

1. Build and install server 0.2.7 (`pnpm nx run pdlc:pack`; see the runbook's install section), then restart Claude
   Desktop.
2. Run `check_spec_kit` for MCM: `ok: true`, and its `hooks` list has
   `{ point: "after_specify", command: "speckit.mcm.spec-stage", handling: "server" }`.
3. Start the spec for MCM issue 1169 with `start_spec`: it returns a branch and a `spec_dir`, and the issue moves to
   *spec in progress*.
