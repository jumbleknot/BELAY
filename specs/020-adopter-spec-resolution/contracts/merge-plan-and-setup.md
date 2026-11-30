# Contract: feature 020 changes

> **Amended by feature 023** (`specs/023-adopter-followups/contracts/changes.md`): a title with no marker now leaves
> the proposal open with a partly-merged comment, instead of closing it.

## Close-on-merge (`scripts/feature-merged.mjs`), amending `specs/016-pdlc-spec-intake/contracts/feature-merged.md`

- The spec folder is found by R1 against `specs/` at the merge commit. Ambiguous: log
  `feature-merged: warning: branch <b> matches more than one spec folder (<list>); nothing written`, exit 0.
- Title marker `partial`: post (once) a comment

  ```text
  Partly merged into `<default>` in <sha7> by pull request #<n> from branch `<b>` ([Partial Feature]).
  The proposal stays open; it closes when a pull request whose title ends in `[Full Feature]` merges.

  <!-- pdlc-partial: sha=<sha> -->
  ```

  Labels and state unchanged. Exit 0.
- Marker `full`: unchanged. Marker `none`: unchanged, and the closing comment gains the line
  `The pull request's title had no [Full Feature] or [Partial Feature] marker, so this merge was taken as the whole feature.`
- The outcomes comment is unchanged and is posted for partial merges too.

## Planning hook (`scripts/feature-dir.mjs`)

Output line `feature directory: <dir> (<source>)`, where `<source>` is one of
`from SPECIFY_FEATURE_DIRECTORY`, `from branch <b>; wrote .specify/feature.json`,
`from branch <b>; replaced .specify/feature.json, which named <old>`, `from branch <b>` (already matching),
`from .specify/feature.json`. Exit codes unchanged (0 / 2).

## `check_setup`, amending `specs/014-pdlc-proposal-intake/contracts/tools.md`

- **Output** adds `warnings: [{code, message}]` (always present; data-model SetupWarning). `ok` is unchanged by it.
- **Labels**: only label **names** are compared, against `contract/proposal-labels.json`. `status/bot-managed` is not
  required. Colour and description are the repository's own.
