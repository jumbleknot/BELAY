# Contract: `scripts/dependency-batch.mjs` (batch helpers)

The CLI is for people and agents. The controller imports the same functions (`selectWaiting`, `mergeWhenGreen` and
`waitForMain`), so both paths share one implementation (FR-034).

Arguments are parsed by `scripts/lib/argv-contract.mjs` (`partitionArgsWithValues`), extended with declared repeatable flags. An unknown or mistyped flag
exits 2 and does nothing.

## Commands

```text
node scripts/dependency-batch.mjs select-waiting [--section rate-limited|awaiting-schedule|pending-status-checks|open-rebase]... [--branch <name>]... [--dry-run]
node scripts/dependency-batch.mjs merge-when-green <pr> [--timeout <seconds>] [--dry-run]
node scripts/dependency-batch.mjs wait-for-main (--sha <sha40> | --pr <n>) [--timeout <seconds>]
```

- **`select-waiting`** ticks the matching unticked dashboard boxes, using the tick rule: re-read the live body, require
  the box exactly once and unticked, and change one character.
  - It never ticks `pending-approval`. Approving remains a person's decision (FR-021).
  - It skips any branch whose PR carries `automerge/non-bot-work`.
  - A box already ticked counts as achieved and is reported.
- **`merge-when-green`**:
  1. Run the eligibility check, unless the caller is a person and passes `--any-author`. That flag exists for hand
     use only; the controller never passes it.
  2. Wait until the head's required `pull_request` checks are all green.
  3. Re-read the PR.
  4. Merge with `--expect-head` and branch deletion.
- **`wait-for-main`** waits for the `guardrails` push run on the sha, or on the PR's merge commit, to conclude. A
  cancelled run is followed to the newest descendant run on `main` (research R7).

The defaults are `--timeout 1800`, and polling every `CI_STATUS_POLL_SECONDS`, 30 by default.

## Exit codes, and how they map to MCM

| Code | Meaning | MCM code |
| --- | --- | --- |
| 0 | achieved, including `already merged <sha>` at the expected head and boxes already ticked | 0 |
| 1 | failed: nothing merged, a required check failed, the head moved, the run on `main` failed | 1 |
| 2 | usage error, or authentication or token-scope failure | 2 (usage), 3 (auth) |
| 3 | timed out with nothing failed: still waiting | 4 |

Code 3 means "still waiting", as it does in `ci-status.mjs`. AGENTS.md teaches agents to branch on exactly that. The
mapping is recorded here so MCM and BELAY can carry fixes both ways.

## Output

The last line of every run is machine-readable:

```text
outcome=<merged|already-merged|nothing-merged|ticked|nothing-to-tick|passed|failed|timeout|usage|auth> reason=<free text, no newline>
```

The tokens come from the environment and never appear in argv or output:

- `DEP_AUTOMERGE_TOKEN` for the controller;
- the operator's git credential for hand use, through `forge-credential.mjs`;
- `FORGE_TOKEN` for reads.

## Tests (FR-036)

`scripts/__tests__/dependency-batch.test.mjs`, unit tier, using an injected fetch double. For each command it covers:

- success, failure and timeout;
- a rerun after an interruption, which ticks or merges nothing twice (Story 9, scenario 4);
- `merge-when-green` merging nothing, which exits 1 and says `nothing-merged`.
