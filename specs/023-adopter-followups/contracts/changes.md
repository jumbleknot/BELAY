# Contract changes: feature 023

Amends `specs/020-adopter-spec-resolution/contracts/merge-plan-and-setup.md` and
`specs/021-backlog-stage-library/contracts/libraries.md`.

## Close on merge (`scripts/feature-merged.mjs`)

| Title ends in | Result |
| --- | --- |
| `[Full Feature]` | closes, as before |
| `[Partial Feature]` | partly-merged comment, open, as before |
| neither | partly-merged comment, open (was: closed) |

The unmarked comment:

```text
Partly merged into `main` in <sha7> by pull request #<n> from branch `<branch>`.
The pull request's title had neither [Full Feature] nor [Partial Feature], so the proposal stays open; it closes when a pull request whose title ends in `[Full Feature]` merges.

<!-- pdlc-partial: sha=<merge sha> -->
```

The marker name `pdlc-partial` is read only by this script, for idempotency. No pdlc tool reads it.

## `forge-pr.mjs open`

Refused, exit 1, no forge call, when the head branch's spec names exactly one proposal and the title has no marker:

```text
✗ branch <b>'s spec (specs/<folder>/) comes from proposal #<n>, so the title must end in [Partial Feature] (more pull requests follow) or [Full Feature] (this one finishes the feature; the proposal closes when it merges)
```

## `moveProposalStage` (`scripts/lib/proposal-stage.mjs`)

Returns `{ status: 'moved' | 'already' | 'resumed', from }`. `resumed`: the latest trailer named the target stage,
branch and spec; only the missing label writes were made, no comment. `from` is `null` when no stage label was held.

## `testCountBody` / `postTestCount` (`scripts/lib/proposal-test-count.mjs`)

Both take an optional `detail` string. Non-empty after trimming: appended as `\n\n<detail>`.

## `check_setup`

`numbered_branches_unscoped` is not raised when `.specify/extensions/git/git-config.yml` has
`pdlc_numbering_patched: true`.
