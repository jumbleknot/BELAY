# Quickstart: validating feature 020

1. `pnpm nx run scripts:test --output-style=static`: the `spec-for-branch`, `feature-merged` and `feature-dir` tests
   pass with 0 skipped.
2. `pnpm nx run pdlc:test --output-style=static`: the `setup-check` tests pass, including the three warnings.
3. Dry run against a real merge: `node scripts/feature-merged.mjs --sha <a feature merge on main> --dry-run` prints
   the closing comment, or the partial comment for a `[Partial Feature]` title. It writes nothing.
4. Planning hook: in a scratch worktree on this branch, write `.specify/feature.json` naming
   `specs/019-clean-spec-first-look` and run `node scripts/feature-dir.mjs`. It prints
   `from branch 020-adopter-spec-resolution; replaced .specify/feature.json, which named specs/019-clean-spec-first-look`.
5. After merge and install of 0.2.9: `check_setup` on BELAY returns `ok: true` and `warnings: []`.
