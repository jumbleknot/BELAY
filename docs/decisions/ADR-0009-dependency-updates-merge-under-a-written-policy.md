# ADR-0009: Dependency updates merge under one written policy, by a separate merging account that stops itself when `main` fails

- **Status:** Accepted
- **Date:** 2026-12-14
- **Approved by:** the maintainer, 2026-12-14, by approving the feature 026 spec (proposal #147, "Proposal: Dependency
  update parity"), which moved the proposal to "in engineering"
- **Related:** supersedes in part [ADR-0007](ADR-0007-self-merging-dependency-fixes.md) (Forgejo's native
  auto-merge, the patch-only boundary, and the heal's scheduled merge);
  [feature 026](../../specs/026-dependency-update-parity/spec.md) (research R1 to R18);
  [feature 011](../../specs/011-renovate-dependency-bot/spec.md) contract rules C1, C4, C7, C8 and C10, amended; MCM
  features 117 and 118, the reuse source

## Context

Under ADR-0007, three kinds of dependency PR merged themselves through Forgejo's "merge when checks succeed": lock-file
maintenance, bare patch updates, and the daily security-heal fix. Everything else waited for a person. By December 2026
that left four gaps:

- **Minor updates, pin updates and security fixes waited for a hand merge.** The rule for what merged itself lived in
  a decision record and a configuration guard. No one statement said it, and nothing let a person pause it.
- **Forgejo's auto-merge has no order, no stop and no record.** Each green PR merged the moment it went green. Nothing
  waited for `main`'s run after a merge, and nothing stopped when that run failed. The only trace of a merge was the
  forge timeline.
- **The proposer was the merger.** The dependency bot both opened the PRs and scheduled their merges. Anyone holding
  its token could merge their own change.
- **MCM had already closed these gaps.** Its features 117 and 118 (2026-12-13) replaced native auto-merge with a
  scheduled controller, after a 48-hour catch-up showed where its update process broke. BELAY runs the same kind of
  bot, and was still exposed to the same failures.

BELAY is a dependency of other repositories, so every merge to `main` reaches them. A widened automatic merge has to
be narrow, recorded, and stoppable.

## Decision

**A scheduled controller is the only automatic merger of dependency PRs.** `.forgejo/workflows/dependency-automerge.yml`
runs `scripts/dependency-automerge.mjs` every 30 minutes, from the default branch only, so no PR can change the code
that judges it. Each pass:

1. reads the written policy, `.forgejo/dependency-automerge-policy.json`, and stops if it is invalid;
2. reads the "Dependency automerge ledger" issue. Its labels are the state (`automerge/paused` set by a person,
   `automerge/stopped` set by the controller), and its comments are the records;
3. merges **at most one** PR: the first, in the policy's order, that the policy admits and whose required
   `pull_request` checks all passed on its current head. The lock-file refresh merges last;
4. after each merge, waits for `main`'s `guardrails` push run on the merge commit, and **stops itself** when that run
   fails, until a later run on `main` passes.

**The policy is one reviewed JSON file** that the controller, the configuration guard and the weekly report all read.
It admits the dependency bot's security fixes, the security-heal PR, a pin group (action SHAs, digests and tool pins),
the lockstep groups, patch and minor npm updates, and the lock-file refresh. It never admits a major, never admits
`github/spec-kit`, and never admits a PR that changes the policy or its enforcer: the policy file, its schema, the
controller and its libraries, `renovate.json`, and `security/**` except one allowlist deletion. A change to the policy
therefore always needs a person's merge.

**Digest pins merge without a cooling-off period.** A digest names one immutable build of a tag the repository already
pins. Renovate cannot age most digests (it has no release timestamp for them), and holding them back only delays
picking up a rebuilt base image's security fixes. The required checks judge them like any other change.

**A separate merging account merges.** `belay-automerge` is a restricted Write collaborator, on no push allowlist, with
a token scoped `write:repository` and `write:issue` (`DEP_AUTOMERGE_TOKEN`). It is distinct from the dependency bot
(which proposes) and from the account that posts CI digests. A ledger record counts only when the merging account
posted it, so a quoted or forged record changes nothing.

**Forgejo's native auto-merge is retired.** No `renovate.json` rule sets `automerge`, and `security-heal.mjs` no longer
asks the forge to merge. Rule C1 now fails any automerge setting, and the heal PR ends with a
`<!-- security-heal -->` trailer that the policy's `security-heal` entry requires.

**Why this is acceptable for a repository whose merges are releases:** the decision to merge is still the required
checks' (`guardrails` and `sast`), as under ADR-0007, but now one change at a time, judged again on `main` before the
next, with a stop that holds until `main` is green and one record per act. Widening to minors and pins is bounded by
the policy's path rules, so a pin update may change only pin lines and an allowlist only lose entries. A person can
pause everything with one label.

Alternatives considered:

- **Keep native auto-merge and add a watcher that cancels scheduled merges when `main` goes red.** Rejected: it races
  the forge, and it still gives no order and no record of the merge decision (research R1).
- **Renovate's own merge (`platformAutomerge: false`).** Rejected, as in ADR-0007: it acts only during a bot run, and
  it cannot stop on `main`.
- **Let the dependency bot's account merge.** Rejected: the proposer would merge its own work (FR-013), and every
  holder of the bot's token could merge.
- **Keep the patch-only boundary.** Rejected by the spec: minor, pin and security PRs were the ones waiting, and the
  required checks judge them as well as they judge a patch.

## Consequences

- **A new account and a new long-lived credential.** `belay-automerge` and the Actions secret `DEP_AUTOMERGE_TOKEN`
  are created by the owner (FR-044). The token rotates every 90 days, and at once on suspected compromise; the renovate
  runbook gives the steps. A guard keeps it out of every workflow that runs on pull requests.
- **The policy is the merge boundary**, and `scripts/__tests__/dependency-automerge-policy.guard.test.mjs` holds it:
  the account inequalities, the self-exclusions, `majors: "never"`, the lock-file refresh last, and no automerge in
  `renovate.json`.
- **`check-renovate-config.mjs` rule C1** changes from "only the two ADR-0007 tracks" to "no automerge anywhere, and
  `rebaseWhen: behind-base-branch`". Rules C4, C7, C8 and C10 are amended for the grouping and the order (feature 026).
- **A stale image-allowlist entry fails `scripts:lint`** (`check-allowlist-pins.mjs`, research R9), so a base re-pin
  goes red until a person deletes or re-keys the entry. That blocks a hand merge too, which is stricter than the spec
  asks.
- **Runner cost:** a controller pass takes seconds and installs nothing, about 12 minutes a day on the single `belay`
  runner (research R17). The controller job publishes failure digests, so the evidence-retention floor rises.
- **The ledger issue is part of the system.** Closing it turns automatic merging off; the controller never creates it.
