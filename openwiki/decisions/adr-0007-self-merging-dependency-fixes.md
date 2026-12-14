---
type: Decision
title: ADR-0007 — lock-file, patch and security-heal PRs merge themselves when green
description: The maintainer's 2026-12-06 decision, after a day of newly published advisories reddening an unrelated PR and every open bot PR, that lock-file maintenance, patch updates and a daily security-heal fix PR merge themselves through Forgejo's auto-merge once guardrails and sast pass; the bot rebasing when behind; the heal job reusing the bot's token; and what it supersedes in ADR-0004. Superseded in part by ADR-0009 (2026-12-14) — the auto-merge controller is now the only merger.
tags: [decision, adr, renovate, dependencies, supply-chain, automerge]
resource: docs/decisions/ADR-0007-self-merging-dependency-fixes.md
resource-sha256: 7d79872d030f5f3b3f5bd572c58b1a7d46ec2fd39e1e304cd04d685d01ea77a3
timestamp: 2026-12-14T02:14:29.399Z
---

# ADR-0007 — self-merging dependency fixes

> **Superseded in part by [ADR-0009](adr-0009-dependency-updates-merge-under-a-written-policy.md)** (2026-12-14,
> feature 026): Forgejo's native auto-merge, the patch-only boundary and the heal's scheduled merge are retired. A
> scheduled controller now merges under a written policy, as a separate account. The heal job, its token reuse and
> `rebaseWhen: behind-base-branch` still stand.

Accepted on 2026-12-06. Three `cross-spawn` advisories landed on a lockfile nothing had touched. Nothing audited
`main`, so an unrelated PR went red first, then every open bot PR. Both of the day's fixes were mechanical: an
in-range refresh, and a same-major override floor. Then each bot merge needed a hand-driven tick, dispatch, wait and
merge, because `main` merges only up-to-date branches and the bot rebased only on conflict.

Three kinds of PR now merge themselves when `guardrails` and `sast` pass, through Forgejo's own auto-merge:

- **lock-file maintenance**;
- **patch** updates;
- the daily **`security-heal`** fix PR (in-range refresh, then a same-major floor; what it cannot fix goes to one
  issue).

The bot rebases when behind (`rebaseWhen: behind-base-branch`). Minor, major, digest and approval-gated updates still
wait for a human.

## Gotchas

- **It supersedes ADR-0004 in part, not whole.** "Proposes and never merges" and the rejected patch automerge are
  replaced. Everything else in [ADR-0004](adr-0004-renovate-dependency-bot.md) stands.
- **A green check is now the merge decision on those tracks.** A patch release that changes behavior but passes
  every test reaches `main` unread. The PR stays in history and is reverted like any merge.
- **The bot's token is reused by the heal job** and mapped only at its heal step. It must be a personal token: a PR
  opened with the run's own token runs no CI. Rotating it affects both workflows
  ([secrets posture](../invariants/secrets-management.md)).
- **Rule C1 holds the boundary**: automerge only on `lockFileMaintenance` and one bare `["patch"]` rule, with
  `automergeType: pr`, platform automerge on and `behind-base-branch`.
- **A new bundle-publishing job raises the evidence floor** from 250 to 275 versions.
