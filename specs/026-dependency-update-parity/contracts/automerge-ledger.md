# Contract: the automerge ledger

**The issue**: "Dependency automerge ledger", labelled `status/bot-managed`, so that `backlog.mjs ready` hides it.
- Its number is `ledgerItem` in the policy.
- The owner creates it. The controller never does, and a missing or closed issue means merging is off.

**The code**: `scripts/lib/automerge-ledger.mjs`, ported from MCM:`scripts/lib/automerge-ledger.mjs`.
- `formatRecord(kind, fields)`
- `parseTrailer(body)`
- `readRecords(comments, { author })`, which throws when `author` is missing
- `hasRecord(records, kind, key)`

## Record format

Every record is one comment: one human sentence, a blank line, then the trailer as the **last line**.

```text
Merged #152 (pin group: 4 updates) at 1a2b3c4 after guardrails and sast passed.

<!-- dep-automerge: kind=merged pr=152 branch=renovate/pin-group head=<sha40> updates=<hex12> merge=<sha40> run=<url> -->
```

- **Value syntax**: values are `[A-Za-z0-9._/:#%-]+`, and an absent field is omitted.
- **Anchoring**: the trailer is anchored at the start of a line, and only the last trailer in a body is read.
- **`outcome` is not `combined`**: `outcome` judges the required checks and drives the stop rule; `combined` is what the
  forge's red/green mark shows. A `main-run` sentence states both, naming any optional check that failed or is still
  running, so "passed" is never read as "main is green". An optional failure never stops merging.

| kind | required fields | posted when |
| --- | --- | --- |
| `merged` | pr, branch, head, updates, merge, run | after a merge returns success |
| `main-run` | merge, outcome (`passed`, `failed` or `cancelled`), run; also `combined` (`success`, `failure` or `pending`: every context on the judged commit, required or not), absent on records before 2026-12-18 | when the push run on `main` covering `merge` concludes |
| `retried` | pr, branch, updates, cause, run | after the retry tick and dispatch |
| `rebased` | pr, head (also branch, updates, which the 3-per-update-set cap counts) | after a rebase tick for the next eligible PR in order that is behind or conflicts |
| `shared-failure` | cause, prs (comma-joined); also `state`, the `dependency-advisories` state at detection, so "failure → success" can be judged | once per episode, when detected |
| `re-requested` | cause, branch, updates | for each tick after the cause passed on `main` |
| `skipped` | state, reason | on each change of merging state or of the skip reason |
| `missing-record` | pr, merge | when a back-fill of `merged` failed; merging halts |

## Trust

- **Who counts**: `readRecords` keeps a comment only when `comment.user.login === accounts.automerge`.
- **Everything else is ignored**: a valid trailer from any other author, including a person quoting a genuine record,
  is returned in `ignored[]` with its link. `ignored[]` has no effect on decisions and is listed in the weekly report
  (FR-031, FR-033).

## Tests (FR-042)

`scripts/__tests__/automerge-ledger.test.mjs`:

- the round trip of `formatRecord` and `parseTrailer`;
- a quoted record is ignored;
- a forged `main-run outcome=passed` from another author leaves the controller stopped (Story 8, scenario 6);
- a missing `author` throws;
- the idempotency keys.
