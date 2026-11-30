# Quickstart: validating feature 021

1. `pnpm nx run scripts:test --output-style=static`: the two library test files pass, and `backlog.test.mjs` passes
   with no edit to its `stage` or `record-tests` tests (`git diff origin/main -- scripts/__tests__/backlog.test.mjs`
   is empty).
2. `grep -n "Spec started on branch\|Test baseline at" scripts/backlog.mjs` finds nothing: the wording lives in the
   libraries.
