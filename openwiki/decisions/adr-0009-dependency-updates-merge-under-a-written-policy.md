---
type: Decision
title: ADR-0009 — dependency updates merge under a written policy
description: The maintainer's 2026-12-14 approval (feature 026, proposal #147) that a scheduled controller, merging as a separate restricted account, is the only automatic merger of dependency PRs — one green eligible PR per pass, in the written policy's order, the lock-file refresh last, judged again on main's guardrails push run and stopped when that run fails — with Forgejo's native auto-merge retired from renovate.json and security-heal, and what it supersedes in ADR-0007.
tags: [decision, adr, renovate, dependencies, supply-chain, automerge]
resource: docs/decisions/ADR-0009-dependency-updates-merge-under-a-written-policy.md
resource-sha256: 3597e3ee82a6fa4efb927b10be32b24d05d4cfca095a4165143fbc8f4823500f
timestamp: 2026-12-14T02:14:29.593Z
---

# ADR-0009 — dependency updates merge under a written policy

Accepted on 2026-12-14, by approving the feature 026 spec. Under [ADR-0007](adr-0007-self-merging-dependency-fixes.md)
lock files, bare patches and the heal PR merged themselves through Forgejo's auto-merge: no order, no stop after a red
`main`, no record, and the proposing bot also scheduled the merges. MCM had replaced the same mechanism (its features
117 and 118).

Now `dependency-automerge.yml` runs `scripts/dependency-automerge.mjs` every 30 minutes. Each pass:

- reads `.forgejo/dependency-automerge-policy.json` and stops if it is invalid;
- reads the "Dependency automerge ledger" issue: its labels are the state (`automerge/paused` by a person,
  `automerge/stopped` by the controller), its comments the records;
- merges **at most one** green eligible PR, in the policy's order, the lock-file refresh last;
- waits for `main`'s `guardrails` push run after each merge, and stops itself when that run fails.

## Gotchas

- **The merger is not the proposer.** `belay-automerge` (secret `DEP_AUTOMERGE_TOKEN`) merges; the dependency bot only
  proposes. A ledger record counts only when the merging account posted it, so a quoted or forged one changes
  nothing.
- **The policy cannot widen itself.** Any PR touching the policy, its schema, the controller, its libraries,
  `renovate.json` or `security/**` (one allowlist deletion aside) needs a person's merge. Majors and `github/spec-kit`
  never merge automatically.
- **Pins in guarded files are judged line by line.** A pin-group PR may change only lines that rule C6's detectors
  recognise as pins; an allowlist may only lose entries.
- **Digest pins merge with no cooling-off period**: a digest is one immutable build of a tag already pinned.
- **Rule C1 now fails any automerge in `renovate.json`.** Re-enabling it would be a second merger the policy cannot see.
- **A stale image-allowlist entry fails `scripts:lint`**, so a base re-pin is red, for hand merges too, until a person
  deletes or re-keys the entry.
- **Closing the ledger issue turns automatic merging off.** The controller never creates it.
