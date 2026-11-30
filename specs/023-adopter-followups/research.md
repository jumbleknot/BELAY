# Research: feature 023

## R1. What an unmarked merge does

- **Decision**: the same "partly merged" comment and tag as `[Partial Feature]`, with a sentence saying neither
  marker was present. The proposal stays open, labels unchanged.
- **Rationale**: MCM's rule (backlog item #124, item 1), adopted by the maintainer on 2026-11-30. A wrong close is
  harder to notice than a missing one, and the next `[Full Feature]` merge still closes the proposal.
- **Alternatives**: keep "no marker closes" (rejected by the maintainer); refuse at merge time (the merge is already
  done when the close runs).

## R2. Where the guard lives

- **Decision**: `forge-pr.mjs open`. It resolves the head branch's spec in the working tree with
  `scripts/lib/spec-for-branch.mjs` and reads its Input line with `scripts/lib/proposal-marker.mjs`. When exactly one
  proposal is named and the title has no marker, it refuses (exit 1) before any forge call.
- **Rationale**: under R1 a forgotten `[Full Feature]` on the last pull request leaves the proposal open at
  `in-engineering`, which `ready` hides. The guard makes the marker a decision taken when the pull request opens.
- **Alternatives**: MCM's extra refusal of `[Full Feature]` while `tasks.md` has open tasks. Not adopted: BELAY ticks
  its last task (recording the PR) after the PR opens.

## R3. The title-marker rule as a library

- **Decision**: move `titleMarker` to `scripts/lib/title-marker.mjs`; `feature-merged.mjs` re-exports it.
- **Rationale**: two callers now. It is not a contract file: MCM keeps its own close on merge.

## R4. Finishing an interrupted stage move

- **Decision**: in `moveProposalStage`, when the latest trailer names the target stage, the same branch and the same
  spec: held stage labels `[target]` → `already`; `[]` → add target; `[x]` where `x → target` is an allowed move →
  remove `x`, add target. Both report `status: 'resumed'`. Anything else follows the normal rules.
- **Rationale**: the write order is comment, remove, add, so these are the only two states an interruption leaves.
- **Alternatives**: label-first order (a failure then loses the trailer, which the Desktop route reads).

## R5. Declaring the numbering patch

- **Decision**: `pdlc_numbering_patched: true` in `.specify/extensions/git/git-config.yml`.
- **Rationale**: the file already holds the numbering settings the check reads. A Spec Kit reinstall that overwrites
  the file also overwrites the patched script, so the key and the patch are lost together and the warning comes back
  when it should.
- **Alternatives**: looking for MCM's marker line in the scripts (fits one repository only).

## R6. Detail in the count comment

- **Decision**: optional `detail` string, trimmed, appended as its own paragraph.
