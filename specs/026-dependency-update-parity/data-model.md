# Data model: Dependency update parity

Each entity lists where it lives, its fields, its validation rules and which requirement it serves. Formats are given
in full in [contracts/](contracts/).

## Auto-merge policy

- **Where**: `.forgejo/dependency-automerge-policy.json`. Its schema is
  `scripts/schemas/dependency-automerge-policy.schema.json`, and the full field list is in
  [contracts/automerge-policy.md](contracts/automerge-policy.md).
- **Who reads it**: `scripts/lib/automerge-policy.mjs`, which the controller, the helpers, `renovate-health.mjs`,
  `security-heal.mjs` and `check-renovate-config.mjs` all use.
- **Fields**:

  | Field | Meaning |
  | --- | --- |
  | `version` | `1` |
  | `accounts` | the [account settings](#account-settings) |
  | `ledgerItem` | the ledger issue's number |
  | `dashboardItem` | the Dependency Dashboard's number |
  | `eligible[]` | `{id, branch \| branchPattern, author: "dependencyBot" \| "securityHeal", updateTypes[]}` |
  | `order[]` | the eligible ids, in merge order |
  | `allowedPaths[]` | globs |
  | `pinOnlyPaths[]` | globs |
  | `deletionOnlyPaths[]` | globs |
  | `neverAutomerge[]` | globs |
  | `neverPackages[]` | packages that never merge automatically |
  | `majors` | the constant `"never"` |
  | `routineCap` | `5` |

- **Validation**: done by `policyProblems()`. Any problem means the controller exits 1 and merges nothing.
  - `order` names exactly the `eligible` ids, each once, and `lock-file-maintenance` is last.
  - The policy file, its schema, the controller, `renovate.json` and `scripts/lib/**` are in `neverAutomerge`.
  - The controller's workflow, `.forgejo/workflows/dependency-automerge.yml`, is covered by `pinOnlyPaths` or
    `neverAutomerge`. The delivered policy uses `pinOnlyPaths`, so the pin group can bump its action pins and any
    other edit to it needs a person (owner's decision at the P1 checkpoint).
  - The account rules below hold.
  - Every glob compiles.
  - `updateTypes` is drawn from `patch`, `minor`, `digest`, `pinDigest`, `pin` and `lockFileMaintenance`, and never
    `major`.
- **Lifecycle**: it changes only through a PR that a person merges (FR-004), because the file is in its own
  `neverAutomerge`.

## Account settings

The `accounts` object inside the policy, the one place each role is named (FR-012).

| Role | Value at delivery | Used by |
| --- | --- | --- |
| `dependencyBot` | `belay-renovate` | eligibility (PR author), non-bot-work detection, the preflight identity check |
| `securityHeal` | `belay-renovate` | eligibility of `security-heal/sca`, and the heal commit identity |
| `automerge` | `belay-automerge` (to be created; owner step) | the only author whose ledger records count |
| `ciDigest` | the owner of `CI_DIGEST_TOKEN` (confirmed by the owner) | the only author whose digests and weekly reports count |

**Rules**:

- `dependencyBot ≠ automerge` (FR-013).
- `automerge ≠ ciDigest`.
- `dependencyBot ≠ ciDigest`.
- `securityHeal` may equal `dependencyBot`, by ADR-0007's token reuse.
- Each value matches `^[A-Za-z0-9][A-Za-z0-9_.-]*$`.

**Renaming one role changes one value here**, and also its secret when the role holds a token (SC-015).

## Merging state

The state is carried by labels on the ledger issue. Nothing else stores it.

| State | Condition | Set by | Cleared by |
| --- | --- | --- | --- |
| `off` | ledger issue missing or closed | a person closing it | a person reopening it |
| `paused` | label `automerge/paused` | a person (one action) | a person (one action) |
| `stopped` | label `automerge/stopped` | the controller, on `main-run outcome=failed` | the controller, when a later run on `main` passes; or a person |
| `waiting` | the last `merged` record has no concluded `main-run` | derived | the `main-run` record |
| `running` | none of the above | — | — |

**Precedence**: `off`, then `paused`, then `stopped`, then `waiting`, then `running`.

**What a pass may do in each state**:

| State | Merges | Retries, rebases, re-requests | Labels and the stop rule |
| --- | --- | --- | --- |
| `running` | yes | yes | yes |
| `waiting` | no | yes | yes |
| `stopped` | no | yes | yes |
| `paused` | no | no | yes: it reconciles labels and still applies the stop rule |
| `off` | no | no | no |

**Showing the state**: each change of state posts one `skipped` record saying why, which gives FR-010 its "since when".

## Automatic merge record (ledger record)

- **Where**: a comment on the ledger issue, written as a sentence followed by a hidden trailer. The format is in
  [contracts/automerge-ledger.md](contracts/automerge-ledger.md).
- **Fields**:

  | Field | Meaning |
  | --- | --- |
  | `kind` | `merged`, `main-run`, `retried`, `rebased`, `shared-failure`, `re-requested`, `skipped` or `missing-record` |
  | `pr` | the PR number |
  | `branch` | the head branch |
  | `head` | the PR head sha |
  | `updates` | 12 hex digits: sha256 of the sorted `(package, from, to)` rows |
  | `cause` | the failure signature or context |
  | `merge` | the merge commit sha |
  | `outcome` | `passed`, `failed` or `cancelled` |
  | `run` | a link to the run |
  | `state` | the merging state |

- **Who counts**: a record is trusted only when its comment author equals `accounts.automerge`. Anything else is an
  [ignored record](#ignored-record).
- **Idempotency keys**:

  | Kind | Key |
  | --- | --- |
  | `merged` | `(pr, head)` |
  | `main-run` | `(merge)` |
  | `retried` | `(pr, branch, updates, cause)`, at most one per key |
  | `rebased` | `(pr, head)`, at most 3 per `(pr, updates)` |
  | `shared-failure` | `(cause)`, while it is open |
  | `re-requested` | `(cause, branch, updates)` |
  | `skipped` | `(state, reason)`, posted only when it changes |

## Eligibility verdict

The result of `preCheck()` followed by `eligibility()`. It is never stored. It is printed by the helper and used by the
controller.

- **Eligible**: `{eligible: true, id, updates}`.
- **Ineligible**: `{eligible: false, reason}`, where `reason` is one of:
  `draft`, `author`, `footer`, `never-automerge`, `path`, `pin-only`, `deletion-only`, `table`, `major`,
  `never-package`, `type`, `non-bot-behind`.

## Failure cause

From `scripts/lib/failure-cause.mjs`.

- **Signature**: `{id, step, logTail, measured}`. A signature is added only with a measured source, a run link, in
  `measured`.
- **Verdict**: `{caused: 'change' | 'not-change', signatures[]}`.
  - It is `not-change` only when every failing required job's digest matches a signature.
  - An unclassified failure, a missing digest, or a digest from another author all give `change`.

## Shared failure

From `scripts/lib/automerge-recovery.mjs`.

- **Fields**: `{context, prs[], since}`.
- **When it exists**: at least 2 open bot PRs, and more than half of them, fail `context`.
- **Lifecycle**: it opens with a `shared-failure` record. It is discharged when `context` passes on `main`, or when
  `dependency-advisories` turns from failure to success, and then `re-requested` records follow.

## Ignored record

A comment carrying a ledger trailer, a `ci-digest` marker or a `renovate-health` marker, posted by an account other
than the one whose job it is. Quoting a genuine record produces one too.

- **Effect**: none on any decision.
- **Reporting**: listed and linked in the weekly report covering the week it was posted (FR-033).

## Bot PR carrying non-bot work

- **What it is**: a bot PR where some commit's author or committer login is not `accounts.dependencyBot` (a null login
  counts).
- **Marker**: the label `automerge/non-bot-work`. The label is the state, reconciled on every live pass (FR-027).
- **Effect**: no `rebase-branch=` tick, no retry and no re-request. A PR that is behind or conflicting is reported as
  needing a person (FR-028). It still merges when green (FR-029).

## Weekly batch

The routine PRs one window creates:

- the pin group;
- patch and minor;
- the lockstep groups;
- the lock-file refresh.

Security fixes and majors are excluded. The batch's cap is `routineCap`, and its order is `order[]`. The weekly report
counts it against the cap.
*Amended 2026-12-24 (FR-058)*: the count covers every PR opened since the window started, merged or not, whose author is
`accounts.dependencyBot`, except security fixes (a `branchPattern` entry). Each one spends the window's budget, so an
update no entry names counts too, such as Renovate's own (#171 on 2026-12-23). A merged PR's branch is read from
`head.label` once the forge has replaced `head.ref` with `refs/pull/<n>/head`. A PR the window opened is **draining** while it is open with no
failing required check (FR-059).

## Override cap exemption

- **Where**: `security/dependencies/override-cap-exemptions.yaml`. It starts empty.
- **Fields**: `{key, reason (≥20 chars), reviewed (YYYY-MM-DD), owner}`.
- **Rules**: an exemption whose key matches no override fails as stale (FR-025).

## Advisory check result

- **Where**: the commit status `dependency-advisories` on `main`'s head, posted with the run token by the
  `advisory-check` job.
- **State**: `success`, `failure` or `error`. The description carries `findings=<n>`, or the reason it could not
  check.
- **Required?** It is never in the required set; a guard test asserts that.

## Per-advisory backlog item

- **What it is**: one open backlog item for each advisory id that the daily heal could not fix (FR-023). Its title
  carries the advisory id, and it is labelled `type/bug` and `priority/p1`.
- **Deduplication**: by the id among open items. A later day's finding comments nothing new.

## Base-image digest record

- **Where**: one file per pinned tag on the branch `renovate-digest-record`; fields and rules in
  [contracts/digest-record.md](contracts/digest-record.md).
- **Trust**: written by `accounts.dependencyBot` only. A commit by anyone else stops recording and serving.
- **Readers**: Renovate, at the commit the recorder verified; the weekly report, for each pin's ages and the week's
  failed or missed runs.
