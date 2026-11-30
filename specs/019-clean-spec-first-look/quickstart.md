# Quickstart: A clean spec from the first look

## Before merge (gates)

```bash
node scripts/check-speckit-overrides.mjs           # the local edit is registered
pnpm nx run scripts:lint --output-style=static
pnpm nx run scripts:test --output-style=static     # stage and feature-merged tests unchanged (SC-003)
pnpm nx run pdlc:lint --output-style=static
pnpm nx run pdlc:test --output-style=static
pnpm nx run pdlc:integration --output-style=static
node scripts/wiki-refresh.mjs --stale
```

## After merge (operator, SC-004)

1. Build 0.2.8 (`pnpm nx run pdlc:pack`), install the `.mcpb`, re-upload the skill zip, and restart Claude Desktop.
2. Start a spec from a ready proposal. The pane's spec tab says it is being drafted, with no template text.
3. Let the assistant write the first draft. The tab shows it, and its Input line is `Proposal #<n>: <title>` alone.
