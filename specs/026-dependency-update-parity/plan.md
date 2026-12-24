# Implementation Plan: Dependency update parity

**Branch**: `026-dependency-update-parity` | **Date**: 2026-12-14 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/026-dependency-update-parity/spec.md` (proposal #147)

## Summary

BELAY's dependency bot gets MCM's behaviour after features 117 and 118. The reuse source is `jumbleknot/MCM` `main`,
read on 2026-12-14.

**What changes**:

- **One merger.** A scheduled controller (`dependency-automerge.yml` running `scripts/dependency-automerge.mjs`)
  becomes the only automatic merger. It merges as a separate account, `belay-automerge`, under a written JSON policy.
  Forgejo's native auto-merge is retired from `renovate.json` and from `security-heal`.
- **One merge at a time.** The controller merges one eligible green PR per pass, in the policy's order. It waits for
  the run on `main` that follows each merge, and stops itself when that run fails.
- **One record per act.** Each act is recorded on a ledger issue, and a record counts only when the merging account
  posted it. Pausing is one label on that issue.
- **Fewer, ordered PRs.** Routine updates collapse into a `pin group`, a `patch and minor` group, the existing lockstep
  groups and the lock-file refresh. The cap is 5, and the lock-file refresh comes last.
- **Self-recovery.** A failure the change did not cause is retried once, by measured signature. A shared failure is
  re-requested once it is fixed on `main`.
- **Breakage shows on `main` first.** An advisory check runs before every bot run, and each advisory the heal cannot
  fix gets one backlog item.
- **New guards** for override bounds, checksum parity and stale image-allowlist entries.
- **Protected non-bot work.** A person's commit on a bot branch is labelled and never rebuilt.
- **A richer weekly report.** It tells the week's story and ignores records from the wrong author.

Everything is Node ES-module scripts under `scripts/`, with no new dependency. **ADR-0009** records the wider policy
and supersedes the merge mechanism and the patch-only boundary of ADR-0007.

## Technical Context

- **Language and version**: Node 26 (the pinned 26.14.0), ES modules. This matches `scripts/`.
- **Primary dependencies**:
  - none new: the controller uses Node built-ins only;
  - `yaml` (existing) for the allowlist, overrides and exemptions;
  - Renovate (existing, version pinned in `check-renovate-config.mjs`), configuration only.
- **Storage**: forge state only. The policy JSON lives in git. Merging state and records live on one forge issue (its
  labels and its comments). Commit statuses are used for the advisory check.
- **Testing**:
  - `node:test` through `pnpm nx run scripts:test`, under the changed-lines coverage gate (80%, floor 89).
  - Unit tests use injected forge doubles. Guard tests pin the workflows and the policy.
  - There is no integration tier for scripts. The live window is FR-045's proof.
- **Target platform**: Forgejo Actions on the `belay` container runner, with Forgejo 15.0.3 as the forge.
- **Project type**: repository tooling (CI scripts and workflows).
- **Performance goals**:
  - a controller pass in about 20 seconds or less (MCM measured 12–17 s);
  - a normal window cleared the same day (SC-006);
  - the advisory check under 1 hour old at the window (SC-007).
- **Constraints**:
  - Fail closed: an unreadable policy, ledger, protection or check state merges nothing.
  - No required check is relaxed (FR-018, FR-041).
  - No credential appears in argv or output.
  - `DEP_AUTOMERGE_TOKEN` never reaches a `pull_request` workflow.
- **Scale and scope**: one repository, about 5 routine PRs a week, 48 controller passes a day, and a single runner.

## Decisions (details and rationale in [research.md](research.md))

| # | Decision |
| --- | --- |
| R1 | A scheduled controller merges, not Forgejo's auto-merge. Scheduled merges are cancelled at cutover. |
| R2 | A JSON policy with a schema. `pinOnlyPaths` reuses rule C6's pin detectors, so pin PRs touching workflows and scripts stay eligible. |
| R3 | Eligibility requires the PR author first, then the footer. Branch name and table never stand in. |
| R4 | `accounts{dependencyBot, securityHeal, automerge, ciDigest}` live in the policy, and the account inequalities are enforced. The preflight checks the bot token's identity. |
| R5 | One ledger issue: labels are the state (`paused`, `stopped`), and comments are the author-trusted records. A missing record is back-filled, or merging halts. |
| R6 | "Green" means `ci-status` code 0 on the head's `pull_request` contexts against branch protection, read with `CI_DIGEST_TOKEN` (admin-only endpoint; amended 2026-12-17). Unreadable protection fails closed. |
| R7 | The stop rule judges the `guardrails` push run on the merge commit. A cancelled run is followed to the next descendant. |
| R8 | Routine groups are the `pin group`, `patch and minor`, the lockstep groups and the lock file. `prHourlyLimit` is 5. The order lives in the policy, with the lock file last. |
| R9 | A new lint rule fails any image-allowlist entry that matches no pinned image, which blocks the re-pin PR until the entry is deleted or re-keyed. The allowlist is `deletionOnlyPaths`. *Amended 2026-12-18*: a bot re-pin deletes the entry itself (`discharge-allowlist.mjs`) and merges only when `image-scan / sweep` passed. |
| R10 | Non-bot work is any commit with an author or committer other than the bot. It gets a label, every tick is withheld, and `security-heal` must not force-push over it. |
| R11 | Retry happens once, only when every failing job matches a measured signature (starting with `advisory-source-unreachable`). Digests are trusted only from `ciDigest`. |
| R12 | A shared failure (at least 2 PRs and more than half fail one context) is re-requested by ticks once the context passes on `main`. |
| R13 | An `advisory-check` job runs before every bot run, with the status `dependency-advisories`. `security-heal` files one item per advisory. PR `sast` is unchanged. |
| R14 | Uncapped overrides fail unless exempted with a reason. Checksum parity is added to rule C8. |
| R15 | `dependency-batch.mjs` provides `select-waiting`, `merge-when-green` and `wait-for-main`. Exit codes are 0, 1, 2 and 3, with 3 meaning still waiting, as in BELAY's `ci-status`. |
| R16 | The weekly report adds the shared failure, the waiting trend, the advisory result, merges with outcomes, the state, the cap, and the ignored and non-bot sections. Freshness trusts `ciDigest` only. |
| R17 | The retention floor rises from 275 to 325. The runner cost is about 12 minutes a day. |
| R20 | *Amendment 2026-12-24*: from the 2026-12-23 window. The window is one clock hour, so the hourly limit is the weekly cap (C4). rustup's versions come from its release channel through a `rustup-dist` custom datasource, and cargo-audit's from its GitHub releases. C8 refuses a checksum-paired tool whose source lists unreleased versions. The report counts the routine PRs the window opened, by the bot only, and says when the window is still draining. |
| R19 | *Amendment 2026-12-20, spiked 2026-12-21*: `scripts/digest-recorder.mjs`, ported from MCM's feature 121, records each tag-and-digest pin's digests on the bot-only branch `renovate-digest-record`. A custom datasource, set in `renovate.yml`, serves it at the commit the recorder verified, so `minimumReleaseAge` picks the newest digest that has passed 3 days. A stamp above `FROM` orders digests. Rule C13 covers it. No ADR: no new credential, account or folder. |

## Constitution Check

*GATE: checked before Phase 0, and re-checked after Phase 1 design.*

| Principle | Verdict |
| --- | --- |
| AI Assistant Constraints: No Vibe Coding, Documentation | **Pass.** spec and plan come first. The doc-impact sweep runs at `/speckit-tasks`, with terms including `ADR-0007`, `automerge`, `platformAutomerge`, `prHourlyLimit`, `never push to a bot branch`, `merge_when_checks_succeed`, `ISSUE_TITLE`, `docker digest pins` and `docker base images`. |
| Behavior-Descriptive Identifiers | **Pass.** Names such as `dependency-automerge.mjs`, `failure-cause.mjs` and `check-allowlist-pins.mjs` describe behaviour. FR ids appear only in traceability comments. |
| Technology agnosticism | **Pass.** The spec has no technology. This plan holds the how. |
| Security: least privilege | **Pass.** The new account gets `write:repository` and `write:issue` only, is on no push allowlist, and holds its token in one workflow step. A guard keeps the token out of `pull_request` workflows. The proposer, merger and digest accounts are all distinct. |
| Security: Secrets Management | **Pass, with a pre-existing gap recorded.** There is one new Actions secret, `DEP_AUTOMERGE_TOKEN`, stored by the owner (FR-044). It rotates every 90 days and at once on suspected compromise, and the runbooks give the steps (research R4). No secret is in git. No other BELAY token has a stated rotation schedule today. That gap predates this feature and is recorded in `openwiki/invariants/unenforced-rules.md`, not left unstated. |
| Security: Dependency Security | **Pass, and strengthened.** It adds the advisory check before every bot run, one item per unfixable advisory, override upper bounds and checksum parity. No gate is weakened (FR-041). |
| Test-Driven Development and TDD checkpoint format | **Pass, enforced in tasks.** Every test task carries Verify RED, with the expected failure, and Verify GREEN. Rule changes get self-test `BREAKS` mutations so RED is visible. |
| Test Type Integrity | **Pass.** Forge doubles appear only in unit tests. There are no `tests/integration` files. The live window (FR-045) is the real-dependency proof and is recorded, not simulated. |
| Code Coverage Policy | **Pass.** New `scripts/*.mjs` and `scripts/lib/*.mjs` are in the existing `scripts` policy (changed lines at least 80%, per module at least 70%, floor 89). No policy change. |
| Logging & Monitoring (audit) | **Pass, adapted.** Every automatic act leaves an author-verified ledger comment, and the forge timeline records the effect. That serves as the audit trail for this CI tooling, as for the existing bot. |
| pnpm and Nx only (ADR-0001) | **Pass.** Tests run through `scripts:test` and `scripts:lint`. The workflow steps run `node scripts/…`, as every existing CI script does. |
| Structural decision asked, not taken | **Pass.** There is no new toolchain, language, top-level folder or dependency with an install script. `scripts/schemas/` is a folder inside `scripts/`. Widening automatic merging is a decision the maintainer approved in the spec; **ADR-0009** records it (FR-006). The new account and secret are owner steps (FR-044). |
| Guards updated, never deleted | **Pass.** C1, C4, C8 and C10 are amended to assert the new premise. The renovate, health and security-heal workflow guards are extended. No guard is deleted (FR-041, SC-016). |
| Wiki same-PR refresh | **Pass, planned.** Docs that openwiki pages cite as their `resource` change, so those pages are refreshed in the same PR, and `AGENTS.md` gains the ADR-0009 index line. The affected docs are `docs/runbooks/renovate.md`, `docs/runbooks/ci.md`, `docs/runbooks/image-scanning.md`, `docs/runbooks/sast.md`, ADR-0004, ADR-0007 and the new ADR-0009. |

**Post-design re-check**: no violation, so Complexity Tracking stays empty.

The one judgement call outside the spec's letter is R9. Making a stale allowlist entry fail a required check also
blocks hand merges. That is stricter than FR-046 asks, and it matches the allowlist file's own stated rule. It is
flagged for the maintainer at tasks review.

## Project Structure

### Documentation (this feature)

```text
specs/026-dependency-update-parity/
├── spec.md
├── plan.md                         # this file
├── research.md                     # R1–R20
├── data-model.md
├── quickstart.md                   # validation guide, owner steps, live window
├── contracts/
│   ├── automerge-policy.md
│   ├── automerge-ledger.md
│   ├── dependency-batch-cli.md
│   ├── renovate-config-rules.md
│   ├── weekly-report.md
│   └── workflows.md
├── checklists/requirements.md
└── tasks.md                        # /speckit-tasks (not created here)
```

### Source code (repository root)

```text
.forgejo/
├── dependency-automerge-policy.json          # NEW: the written policy (FR-001, FR-012)
└── workflows/
    ├── dependency-automerge.yml              # NEW: the controller, every 30 min (FR-001–FR-010, FR-019–FR-020, FR-027–FR-032)
    ├── renovate.yml                          # + advisory-check job, identity preflight (FR-022, FR-024)
    ├── renovate-health.yml                   # unchanged schedule; the report grows
    └── security-heal.yml                     # no native auto-merge (via the script)
renovate.json                                 # automerge off everywhere; pin group, patch and minor; limit 5; order
scripts/
├── dependency-automerge.mjs                  # NEW: the controller pass
├── dependency-batch.mjs                      # NEW: the helpers' CLI (FR-034–FR-036)
├── dependency-advisory-check.mjs             # NEW: the advisory job (FR-022, FR-024)
├── check-allowlist-pins.mjs                  # NEW: stale image-allowlist entries fail (FR-046)
├── schemas/dependency-automerge-policy.schema.json   # NEW
├── lib/
│   ├── automerge-policy.mjs                  # NEW: load, validate, preCheck, eligibility
│   ├── automerge-ledger.mjs                  # NEW: records and author trust
│   ├── automerge-recovery.mjs                # NEW: shared failures, re-request
│   ├── failure-cause.mjs                     # NEW: measured signatures, trusted digests
│   ├── renovate-dashboard.mjs                # NEW: live-body checkbox ticks
│   ├── non-bot-work.mjs                      # NEW: commit authorship, label reconcile
│   └── argv-contract.mjs                     # repeatable value flags
├── check-renovate-config.mjs                 # C1/C4/C7/C8/C10 amended, C12 new, pinLineDetectors exported, identity preflight
├── check-override-consistency.mjs            # uncapped fails unless exempted (FR-025)
├── security-heal.mjs                         # accounts from policy, footer, non-bot guard, item per advisory, "unable to check"
├── renovate-health.mjs                       # new sections, author trust (FR-031, FR-033, FR-037–FR-040)
├── ci-status.mjs                             # exports any helper the controller needs (event-scoped sha verdict)
├── backlog.mjs                               # setup-labels: automerge/* labels
├── project.json                              # lint runs check-allowlist-pins and the new self-tests
└── __tests__/                                # NEW test files per contract; guards extended
security/dependencies/override-cap-exemptions.yaml    # NEW, empty
infrastructure-as-code/forgejo/registry-retention.yaml # floor 275 → 325
docs/decisions/ADR-0009-*.md                  # NEW (FR-006); ADR-0007 marked superseded in part
docs/runbooks/renovate.md, ci.md, image-scanning.md   # FR-043; "never push to a bot branch" reconciled
openwiki/…                                    # same-PR refresh; secrets-management.md token table
specs/011-renovate-dependency-bot/contracts/renovate-config.md   # rule table amended
```

**Structure decision**: everything lives in the existing `scripts` Nx project and `.forgejo/`. No new project, package
or top-level folder.

## Delivery order and owner gates

Each step is independently testable. `/speckit-tasks` turns them into RED/GREEN tasks.

1. **The policy, accounts and guards** (Story 1, Story 3): the schema, `automerge-policy.mjs`, the policy guard, and
   the C1, C4, C10 and C12 amendments. `renovate.json` automerge goes off **only together with** step 3, so no window
   runs with neither merger.
2. **The ledger, state and helpers** (Story 2, Story 8, Story 9).
3. **The controller and workflow** (Stories 1, 2 and 7). Then, in the same PR, comes the cutover: cancel scheduled
   native merges, and turn off security-heal's scheduling.
4. **Grouping and order** (Story 4).
5. **Recovery** (Story 5): failure causes, retry, shared failure and re-request.
6. **`main` first** (Story 6): the advisory check, items per advisory, override bounds, checksum parity, the allowlist
   rule.
7. **The weekly report** (Story 10).
8. **Docs, ADR-0009, the wiki refresh and retention.**
9. **The live window** (FR-045), recorded at close-out.

**Owner gates (FR-044)**: work stops and asks before the first live controller pass, for these steps (quickstart §0):

- the account;
- the secret;
- the protection read;
- the ledger issue;
- the `ciDigest` account.

Steps 1 and 2 and the tests can complete before then. **PR batching**: one PR is likely, per
`pull-request-batching.md`. Split it only if a failure would be ambiguous. The rule that `renovate.json` and the
controller land together is fixed either way.

## Complexity Tracking

No constitution violations to justify.
