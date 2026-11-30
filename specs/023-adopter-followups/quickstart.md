# Quickstart: validating feature 023

1. `node --test scripts/__tests__/feature-merged.test.mjs scripts/__tests__/forge-pr.test.mjs scripts/__tests__/proposal-stage.test.mjs scripts/__tests__/proposal-test-count.test.mjs scripts/__tests__/title-marker.test.mjs` passes.
2. `node mcp-servers/pdlc/scripts/contract-manifest.mjs --check` exits 0.
3. Opening this feature's own PR with an unmarked title would pass (023 is not from a proposal); the guard is proven by
   the forge-pr tests.
4. After 0.2.11 is installed, `check_setup` on a repository with `pdlc_numbering_patched: true` has no
   `numbered_branches_unscoped` warning.
