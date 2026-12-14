# ADR-0007: Lock-file, patch and security-heal PRs merge themselves when green, and the heal job reuses the bot's token

- **Status:** Accepted; superseded in part by [ADR-0009](ADR-0009-dependency-updates-merge-under-a-written-policy.md)
  (Forgejo's native auto-merge, the patch-only boundary and the heal's scheduled merge: a scheduled controller now
  merges under a written policy, as a separate account)
- **Date:** 2026-12-06
- **Approved by:** the maintainer, 2026-12-06, in a Claude Code session, after the session proposed four changes to
  stop the day's dependency failures recurring. "do all 4", then, on how to fix a newly published advisory:
  "report plus an automatic fix PR and it auto-merges if green - reuse the bot's token"
- **Related:** supersedes in part [ADR-0004](ADR-0004-renovate-dependency-bot.md) ("proposes and never merges" and
  its rejected "automerge for patch updates"); [feature 011](../../specs/011-renovate-dependency-bot/spec.md) FR-002 and
  contract rule C1, amended; [feature 007](../../specs/007-dependency-downgrade-gate/spec.md) (the downgrade gate)

## Context

On 2026-12-06 three `cross-spawn` advisories were published against a lockfile nothing had touched:

- Nothing audited `main` on a schedule. The first sign was an unrelated docs PR (#132) failing `sast`.
- Three open bot PRs (#129 to #131) had been cut before the fix, so they failed too.
- The fix was mechanical: an in-range lockfile refresh.

The nx 24.1.0 PR (#131) then failed the downgrade gate:

- nx pins `minimatch` 11.0.8 exactly, which is inside GHSA-3924-r96c-gp9w.
- The fix was mechanical again: a same-major override floor in `pnpm-workspace.yaml`, written by hand from the
  gate's output.

Landing the four bot PRs then took a human-driven loop for each one. `main` merges only up-to-date branches, and the
bot rebased only on conflict (`rebaseWhen: conflicted`). So each merge left the rest behind:

1. tick the PR's rebase box;
2. dispatch a live run;
3. wait for CI;
4. merge.

None of the work in that loop needed judgment. The judgment was already encoded in the required checks.

## Decision

**Three kinds of PR merge themselves once `guardrails` and `sast` pass**, through Forgejo's own auto-merge ("merge
when checks succeed"). Nothing pushes to `main`.

1. **Lock-file maintenance** from the dependency bot.
2. **Patch updates** from the dependency bot: one bare `matchUpdateTypes: ["patch"]` rule. Minor, major and digest
   updates, and anything waiting for dashboard approval, still wait for a human. `check-renovate-config.mjs` rule C1
   holds that boundary.
3. **The security-heal PR.** The daily `security-heal` workflow audits `main`. For each un-allowlisted advisory it
   tries an in-range refresh, then an override floor in the same major, re-auditing after each. It opens one PR on
   `security-heal/sca` and schedules its auto-merge. What it cannot fix goes to one issue and fails the run.

The bot rebases its PRs whenever they fall behind (`rebaseWhen: behind-base-branch`). Self-merging under an
up-to-date rule needs that, and it also lets open PRs heal onto a fix that lands on `main`.

**The heal job reuses the dependency bot's token** (`RENOVATE_TOKEN`). It maps the token to `SECURITY_HEAL_TOKEN` in
its one heal step, to push its branch, open the PR and schedule the merge. It must be a personal token, because a PR
opened with the run's own token does not run CI. The bot's account already has exactly the scopes this needs.

Alternatives considered:

- **Report only, and leave the fix to a human.** Rejected by the maintainer: both of the day's fixes were mechanical,
  and a report still leaves the bot PRs red until someone acts.
- **A new, separate bot account and token for the heal job.** Rejected by the maintainer: it is one more long-lived
  credential to rotate, and it would carry the same scopes as the one that already exists.
- **Renovate's own merge (`platformAutomerge: false`) or branch automerge.** Rejected. Renovate's own merge happens
  only during a run, so up to six hours late. Branch automerge pushes to the protected `main`.
- **Automerge for minor updates too.** Not taken. A minor can change behavior that consumers see, and BELAY is a
  dependency of other repositories.

## Consequences

- **A green required check is now the merge decision for these three tracks.** Their quality is only as good as
  `guardrails` and `sast`. A regression those checks cannot see reaches `main` without a human reading it. That
  includes a patch release that changes behavior and still passes every test. The PR stays visible, and it can be
  reverted like any merge.
- **The bot's token is used in a second workflow** (`security-heal.yml`) and is mapped there to the heal step only.
  The [secrets posture](../../openwiki/invariants/secrets-management.md) and the CI runbook's secrets table name both
  workflows. Rotating it affects both.
- **A new scheduled job publishes a failure-digest bundle**, so the evidence-retention floor rises from 250 to 275
  (25 runs × 11 jobs, `infrastructure-as-code/forgejo/registry-retention.yaml`).
- **`check-renovate-config.mjs` rule C1** changes from "no automerge anywhere" to "only the two tracks, with
  `automergeType: pr`, platform automerge on, and `rebaseWhen: behind-base-branch`".
- **The downgrade gate prints the override line to add** (`suggestOverrideFloor`, shared with the heal job). Turning
  that line into a fix is the same calculation in both places.
- **More CI runs:** every bot PR that falls behind is rebased and re-checked at the next bot run, capped by
  `prConcurrentLimit` (6).
