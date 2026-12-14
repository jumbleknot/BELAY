---
type: Runbook
title: The dependency bot (Renovate) — what it proposes, when, and how it fails loudly
description: BELAY's self-hosted Renovate on the belay runner, as the restricted belay-renovate account — it proposes, and only lock-file maintenance and patch updates merge themselves when green (ADR-0007), rebased whenever they fall behind; a security channel four times a day and a Wednesday window in UTC; every pin managed or excluded, held to rules C1–C11 by check-renovate-config.mjs; version-and-sha256 pairs moved together and verified on every PR; the dashboard kept out of backlog ready; and a run judged from its own log, never its exit code.
tags: [renovate, dependencies, supply-chain, ci, runbook]
resource: docs/runbooks/renovate.md
resource-sha256: 663ab62f8051e1a95ef5a4a92d25d21069c3a8feab72aae9b262172279384672
timestamp: 2026-12-14T03:40:15.196Z
---

# The dependency bot (Renovate)

`.forgejo/workflows/renovate.yml` runs Renovate against this repository only, as the restricted
`belay-renovate` account ([ADR-0004](../decisions/adr-0004-renovate-dependency-bot.md)). It **proposes**
pull requests, and CI judges them like any other. **Lock-file maintenance and patch updates merge themselves**
through Forgejo's auto-merge once `guardrails` and `sast` pass; minor, major, digest and approval-gated updates
wait for a human ([ADR-0007](../decisions/adr-0007-self-merging-dependency-fixes.md)).

- **It rebases its own PRs when they fall behind** (`rebaseWhen: behind-base-branch`), because `main` merges only
  up-to-date branches. Open PRs land one per run with no tick. Never push to a bot branch.
- **A bot PR failing `sast` is almost always fixed on `main`**: a new advisory (in-range refresh) or a pinned
  vulnerable transitive (the downgrade gate prints the override line). The daily `security-heal` job makes that
  fix itself when it is mechanical, and the bot rebases onto it.

- **When**: a security channel at 01:17, 07:17, 13:17 and 19:17 UTC (advisory fixes only, within about
  18 hours) and a routine window on Wednesday at 05:00 UTC (at most 4 PRs, lock files first). Everything is
  in UTC, so daylight saving cannot move the window off its cron.
- **Every pin is managed or excluded.** `node scripts/check-renovate-config.mjs` detects every pinned version
  and digest in the tree, and fails on one that `renovate.json` does not manage and
  `security/dependencies/unmanaged-pins.yaml` does not exclude. It also holds the window, limits, groups,
  holds and automerge (rules C1–C11), in `scripts:test` and `scripts:lint`.
- **Majors wait for a tick** on the Dependency Dashboard. Spec Kit waits on every update. Ticking a box is the
  only allowed interaction with the dashboard, which `backlog.mjs ready` never lists.
- **Version-and-sha256 pairs move together** (Trivy, rustup-init, cargo-audit): a post-upgrade task
  re-derives the sha256, and the publisher's checksum must agree. The `sast` job verifies every pair that
  moved on every PR.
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
    deletes nothing.

## Gotchas

- **The platform is `forgejo`, not `gitea`** (item #70): Renovate is removing Forgejo support from its gitea
  platform. The host type is `forgejo` too, so key any host rule for the forge on `forgejo`.
- **Never hand-close a bot PR**: the bot reads it as rejected and never proposes that version again. Add a
  hold instead, with `Why:`, `item #N` and `Re-check:`.
- **A base re-pin that discharges an image-scan allowlist entry** must also delete the entry in the same PR.
- **A failed post-upgrade task still opens the PR**; the required check stops it merging
  ([register](../invariants/unenforced-rules.md)).
- **Validating locally installs Renovate's whole dependency tree**, which was killed for memory (exit 137) in
  the dev container. Let the `sast` job validate.
