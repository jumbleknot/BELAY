---
type: Runbook
title: The dependency bot (Renovate) — what it proposes, when, and how it fails loudly
description: BELAY's self-hosted Renovate on the belay runner, as the restricted belay-renovate account — it proposes and merges nothing; the dependency auto-merge controller merges one green PR at a time under a written policy, as belay-automerge, recording each merge and stopping when main fails (ADR-0009); a security channel four times a day and a Wednesday window of at most 5 PRs in UTC; every pin managed or excluded, held to rules C1–C12 by check-renovate-config.mjs; version-and-sha256 pairs moved together and verified on every PR; the dashboard kept out of backlog ready; and a run judged from its own log, never its exit code.
tags: [renovate, dependencies, supply-chain, ci, runbook]
resource: docs/runbooks/renovate.md
resource-sha256: 5043e49cdc72f7eb9302ffbe318606a239079e9093e0d1e1953e96a3e5af77f9
timestamp: 2026-12-24T14:04:05.157Z
---

# The dependency bot (Renovate)

`.forgejo/workflows/renovate.yml` runs Renovate against this repository only, as the restricted
`belay-renovate` account ([ADR-0004](../decisions/adr-0004-renovate-dependency-bot.md)). It **proposes**
pull requests, and CI judges them like any other. **Renovate merges nothing.** The dependency auto-merge
controller (`dependency-automerge.yml`, every 30 minutes, as `belay-automerge`) merges at most one bot PR a pass,
when the written policy `.forgejo/dependency-automerge-policy.json` allows it and its required checks are green on
its head, in the policy's order with the lock-file refresh last. Majors and Spec Kit wait for a human
([ADR-0009](../decisions/adr-0009-dependency-updates-merge-under-a-written-policy.md), superseding
[ADR-0007](../decisions/adr-0007-self-merging-dependency-fixes.md) in part).

- **Pause and stop live on the ledger issue**: a person adds `automerge/paused`; a failed run on `main` after an
  automatic merge sets `automerge/stopped` until a run on `main` passes. Every merge and state change is a ledger
  comment, and only comments by `accounts.automerge` count. A `main-run` record that says "passed" means the required
  checks passed; its `combined` field and sentence say whether main is actually green, naming any failed optional check.
- **The accounts are named once, in the policy**: the bot proposes, `belay-automerge` merges, and the policy refuses
  the two being the same.
- **A person may push a fix to a bot branch**: the PR is labelled `automerge/non-bot-work`, never ticked for a rebase
  (that would drop the commit), and still merges when green. A commit email no account owns counts as a person's
  commit, so every bot commit carries the email the forge holds for its account.
- **A bot PR failing `sast` is almost always fixed on `main`**: a new advisory (in-range refresh) or a pinned
  vulnerable transitive (the downgrade gate prints the override line). The daily `security-heal` job makes that
  fix itself when it is mechanical; a failure most bot PRs share is re-requested once its check passes on `main`.
- **`dependency-batch.mjs`** is the controller's own code for people: `select-waiting`, `merge-when-green`,
  `wait-for-main`, with `ci-status`'s exit codes (3 is still waiting).

- **When**: a security channel at 01:17, 07:17, 13:17 and 19:17 UTC (advisory fixes only, within about
  18 hours), each run preceded by a repo-wide advisory check (`dependency-advisories`, never required), and a
  routine window on Wednesday, 05:00–05:59 UTC (at most 5 PRs, in the policy's order; one clock hour, because the
  controller's extra runs would give each further hour another 5). Everything is in UTC, so daylight
  saving cannot move the window off its cron.
- **Every pin is managed or excluded.** `node scripts/check-renovate-config.mjs` detects every pinned version
  and digest in the tree, and fails on one that `renovate.json` does not manage and
  `security/dependencies/unmanaged-pins.yaml` does not exclude. It also holds the window, limits, groups,
  holds, the order, checksum parity and the policy's groups (rules C1–C13), in `scripts:test` and `scripts:lint`.
- **A base image pinned by digest is served from a record** (feature 026, Story 11). Renovate alone restarts the
  3-day cooling-off at every upstream rebuild. So `digest-recorder.mjs` appends each digest to the bot-only branch
  `renovate-digest-record` before every run, and the bot proposes the newest one that has aged. A
  `# renovate-matured:` stamp sits above the `FROM` line, and rule C13 checks the wiring. Never edit or delete the
  branch. The owner protects it once.
- **Majors wait for a tick** on the Dependency Dashboard. Spec Kit waits on every update. Ticking a box is the
  only allowed interaction with the dashboard, which `backlog.mjs ready` never lists.
- **Version-and-sha256 pairs move together** (Trivy, rustup-init, cargo-audit): a post-upgrade task
  re-derives the sha256, and the publisher's checksum must agree. The `sast` job verifies every pair that
  moved on every PR. Each pair's versions come only from a source that lists released versions, never git tags
  (rustup reads its release channel), because a tag can exist before its checksum is published.
- **A run that did nothing is not green.** A preflight fails on a missing or refused token, and the verdict
  judges Renovate's own log. A dispatch defaults to a dry run. The record is the commit statuses
  `renovate/verdict` and `renovate/mode`.

- **The health loop watches the bot, and the bot watches it back.**
  - A weekly job (Wednesday 08:30 UTC) checks the lock-file window and posts one comment on `Dependency-bot health
    reports`: four lines when healthy, ending in a trailer the next week's trend is read from (feature 026). Only reports
    and trailers `accounts.ciDigest` posted count; forged ledger, digest or report comments are listed with links.
  - It judges the window by **that run's own** `renovate/verdict`, picked by the status's run link. Every run on an
    unchanged `main` posts to one commit, and the combined status shows only the newest (item #77).
  - The bot's own run fails its verdict when that report is more than 8 days old.
  - A daily reaper deletes merged, unused branches, so the bot never reuses one.
  - The run token gets 403 on `/branch_protections`, so that one read uses `CI_DIGEST_TOKEN`; without it the reaper
    deletes nothing. The merging account gets 403 too (admin only), so the controller reads it the same way.

## Gotchas

- **The platform is `forgejo`, not `gitea`** (item #70): Renovate is removing Forgejo support from its gitea
  platform. The host type is `forgejo` too, so key any host rule for the forge on `forgejo`.
- **Never hand-close a bot PR**: the bot reads it as rejected and never proposes that version again. Add a
  hold instead, with `Why:`, `item #N` and `Re-check:`.
- **A base re-pin that discharges an image-scan allowlist entry** heals without a person: every Docker update runs
  `discharge-allowlist.mjs`, which deletes the stranded entry so `check-allowlist-pins.mjs` passes. The controller
  merges the PR only when `image-scan / sweep` passed on it (policy `extraRequiredContexts`). Rule C6 does not read
  the allowlist, so an emptied list cannot leave a stale exclusion that fails the lint.
- **Known limit (MCM #1260)**: when `accounts.ciDigest` is the owner's own account, a digest the owner quotes by hand
  counts as genuine.
- **A failed post-upgrade task still opens the PR**; the required check stops it merging
  ([register](../invariants/unenforced-rules.md)).
- **Validating locally needs `--ignore-scripts`.** Without it the install compiles `re2` with one job per CPU, because
  its prebuilt needs a newer glibc than the image has, and that hung the dev container for an hour (item #179). The
  `sast` job stays the authority.
