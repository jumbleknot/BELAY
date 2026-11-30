# Contract: feature 021 libraries

> **Amended by feature 023** (`specs/023-adopter-followups/contracts/changes.md`): `moveProposalStage` can return
> `resumed`, and `testCountBody`/`postTestCount` take an optional `detail`.

## `scripts/lib/proposal-stage.mjs`

`moveProposalStage(port, { number, target, branch, spec })`, `spec` like `specs/NNN-slug` (no trailing slash):

1. `target` not `spec-in-progress`/`in-engineering`, or no `branch`, or a trailer that cannot be rendered → refusal.
2. `getIssue`: a pull request, not `type/proposal`, `status/bot-managed`, or not open → refusal (today's messages).
3. Current stage from labels; latest trailer from `listComments`. Same stage and same branch → `{ status: 'already' }`.
4. `checkTransition(from, target)` failure → refusal.
5. `comment(n, text + trailer)`, then `removeLabel(old)`, then `addLabel(new)` → `{ status: 'moved', from }`.

The comment texts are today's (`Spec started on branch …` / `Planning started on branch …`).

## `scripts/lib/proposal-test-count.mjs`

`postTestCount(port, { specText, point, head, branch, count, base, delta })`: no marker, two markers, not a proposal,
bot-managed, or not open → `{ skipped }` and no write; otherwise `comment` with `testCountBody(...)` → `{ posted }`.
