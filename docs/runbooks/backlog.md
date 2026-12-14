# The backlog — Forgejo Issues, driven by the assistant

The BELAY backlog lives in this repository's own Forgejo issue tracker. The maintainer works it through
the web UI; the coding assistant works it through `scripts/backlog.mjs`. The tracker is the one source of
truth for cross-feature work; inside a feature, `tasks.md` stays authoritative (see "Tasks to issues").

Feature: [specs/003-backlog-taskstoissues](../../specs/003-backlog-taskstoissues/spec.md). Decision rules for the assistant:
[.claude/skills/forgejo-issues/SKILL.md](../../.claude/skills/forgejo-issues/SKILL.md).

**No backlog operation creates a commit, branch, pull request or CI run.** That is the property the whole
design rests on: issue changes are HTTP calls, so there is no commit → PR → CI cycle to pay for a
one-line backlog edit.

## Commands

```bash
node scripts/backlog.mjs --help          # full flag reference, exit codes, measured API quirks
node scripts/backlog.mjs ready           # open, unblocked, priority-ordered; never the bot's dashboard, a draft proposal, or a spec in progress or in engineering
node scripts/backlog.mjs list [--state open|closed|all] [--label L]... [--milestone M] [--q TEXT]
node scripts/backlog.mjs show <n>
node scripts/backlog.mjs create --title T --body-file F [--label L]... [--milestone M]
node scripts/backlog.mjs update <n> [--state closed] [--add-label L] [--remove-label L] [--body-file F]   # not for a proposal
node scripts/backlog.mjs stage <n> <spec-in-progress|in-engineering> --spec specs/NNN-slug --branch <branch> [--json]   # a proposal's stage (the hooks run it)
node scripts/backlog.mjs record-tests --spec specs/NNN-slug --point baseline|close-out   # the tasks template's count tasks
node scripts/backlog.mjs comment <n> --body-file F
node scripts/backlog.mjs dep <n> --blocked-by <m> [--remove]
node scripts/backlog.mjs setup-labels [--dry-run]     # idempotent
node scripts/backlog.mjs setup-milestone NNN-slug     # idempotent
node scripts/backlog.mjs validate-form
```

An operator CLI, run directly with `node` like `ci-status.mjs` and `forge-pr.mjs`; it is not a test,
lint or build operation. Its unit tests run under Nx, through `pnpm nx run scripts:test`.

Exit codes: 0 ok · 1 unexpected · 2 usage or validation · 3 missing credential · 4 authorization ·
5 transport.

## The credential

| Variable | Permissions | Used for |
| --- | --- | --- |
| `FORGE_ISSUE_TOKEN` | `write:issue` + `read:repository` | every write; preferred for reads |
| `FORGE_TOKEN` | read-only (`ci-status.mjs`) | read fallback when the write token is absent |

Set both as user environment variables (on Windows, System Properties → Environment Variables), then
restart the editor or terminal, because a running process keeps its old environment. With the write token
unset, reads still work through `FORGE_TOKEN`, and writes are refused, naming the missing variable.

The two tokens stay separate on purpose. `FORGE_TOKEN`'s read-only scope is what `ci-status.mjs` relies
on; widening it would couple two tools to one credential and silently give the CI-status path write
capability. Separate tokens, separate revocation. Pull requests use neither: `forge-pr.mjs` writes with
the git credential (see [ci.md](ci.md)).

### Its reach is account-wide, by decision

> The write credential is **not** restricted to this repository. That is a deliberate choice, not an
> oversight. Forgejo tokens are account-wide — there is no repo-scoped token
> upstream — so **permission scope** is the server-side bound: this credential can write items and read
> repositories, and cannot push code, read packages or administer anything.
>
> The client-side bound is the tooling's **same-repository write guard**: every write asserts that the
> owner/repo it is about to address is the one derived from `git remote get-url origin`, and refuses
> otherwise. It is checked twice — once against any `--repo` value, and again at the request boundary so
> a mis-built path cannot slip through. **For this tool, that guard is what keeps writes here.** The token's *scope* bounds what
> any client can do (issues only: no push, packages or admin), not which repository — so the guard exists only in
> `scripts/backlog.mjs`, and any other client holding the token can write issues in any repository on the account.

Do **not** try to check the token's permissions by reading `permissions` from the repository API: it
reports what the owning *account* may do with the repository, not what the token may do. An
item-write-only token on an admin account reports `admin: true` and still cannot push a commit. No
endpoint this token can reach reports its own scopes (`/user` → 403; it carries no `read:user`), so the
scope split is proven behaviourally — the write sequence succeeds under it and the same four write verbs
return **403** under `FORGE_TOKEN`. That negative half is the only check that the read-only token has
not been widened; re-run it if either credential is ever re-minted.

## Conventions

**Labels** (created once by `setup-labels`, twenty-one of them; it creates only the missing ones, so re-run it once
after a change adds labels):

| Family | Names |
| --- | --- |
| type | `type/bug` `type/feature` `type/tech-debt` `type/chore` `type/proposal` — exactly one |
| priority | `priority/p1` `priority/p2` `priority/p3` — exactly one |
| status | `status/blocked` (the dependency graph is the intended authority — but `ready` skips the graph for a labelled item, so a stale label silently hides it; it warns for an unlabelled item with an open blocker) · `status/needs-spec` (too large to implement directly: it goes through `specs/NNN-*/` spec → plan → tasks first) · `status/bot-managed` (the dependency bot's Dependency Dashboard issue: `ready` never lists it, and prints `(n bot-managed item(s) not listed)` instead; never edit or close it, see [renovate.md](renovate.md#reading-the-dashboard)) · `status/proposal-draft` (a proposal still being shaped: `ready` never lists it, and prints `(n draft proposal(s) not listed)`) · the four spec stages of a proposal (feature 016): `status/spec-in-progress` (its spec is being written and clarified: hidden, `(n spec(s) in progress not listed)`), `status/ready-to-plan` (its spec is approved and published on its feature branch: listed with `branch:` and `spec:`), `status/in-engineering` (planning has started: hidden, `(n item(s) in engineering not listed)`), `status/merged` (its feature branch merged; the issue is closed) |
| bot PRs | `dependencies` `security` — the dependency bot's pull requests, not backlog labels |
| automerge | `automerge/paused` `automerge/stopped` — on the dependency auto-merge ledger issue only, where they are the controller's state · `automerge/non-bot-work` — on a bot PR a person has pushed to (feature 026, [renovate.md](renovate.md#pause-and-stop)). Not backlog labels |

The proposal family's names, colours and descriptions are copied from the shared contract
`mcp-servers/pdlc/contract/proposal-labels.json` (feature 014); a test holds `TAXONOMY` equal to it.

**Milestones** map to feature directories (`NNN-slug`). No milestone is normal — that is the free
backlog. A milestone must exist before it can be used: an unknown name is refused locally, because the
API would silently ignore it.

**The item form** at `.forgejo/issue_template/backlog-item.yaml` fixes four sections — context,
acceptance criteria, affected components, discovered-during — so an operator-filed item and an
assistant-filed item are structurally identical. It only takes effect from the **default branch**;
`validate-form` says so explicitly rather than reporting the form as broken.

**The proposal form** at `.forgejo/issue_template/proposal.yaml` (feature 014) is a byte-identical copy of the
master, `mcp-servers/pdlc/contract/proposal.yaml`; a test fails if they differ. It files an issue titled
`Proposal: <feature name>` with `type/proposal` + `status/proposal-draft`, and nine sections, the same ones a
Claude Desktop session writes through the `pdlc` server ([pdlc.md](pdlc.md)). `validate-form` reports both forms,
and marks one that is only in the working tree as "not yet on the default branch".

**Proposals** are feature ideas before they have a spec. A proposal moves through stages, one stage label at a time
(the normative table and transitions: [specs/016-pdlc-spec-intake/contracts/stages.md](../../specs/016-pdlc-spec-intake/contracts/stages.md)):

| Stage | Labels | `ready` | Moved there by |
| --- | --- | --- | --- |
| Draft | `type/proposal` + `status/proposal-draft` + one `priority/*` | hidden, counted in the note | the form, or the `pdlc` server |
| Ready | `type/proposal` + `status/needs-spec` + one `priority/*` | listed in priority order | the author |
| Spec in progress | `status/spec-in-progress` replaces `status/needs-spec` | hidden, counted in the note | `start_spec` in Claude Desktop, or the `after_specify` hook |
| Ready to plan | `status/ready-to-plan` | listed, with `branch:` and `spec:` | `approve_spec` in Claude Desktop |
| In engineering | `status/in-engineering` | hidden, counted in the note | the `after_plan` hook |
| Merged | `status/merged`; the issue is closed | never | `feature-merged` in CI, on the merge into `main` |

Every stage change posts a comment **first** and changes the label second. The comment ends in one machine-readable
trailer, `<!-- pdlc-stage: stage=… branch=… spec=specs/NNN-slug/ -->`; `ready` reads the latest one for `branch:`
and `spec:`.

**Pick-up of a ready proposal** (no spec yet): `show <n>`, then `/speckit-specify` started with
`Proposal #<n>: <title>` followed by its body. The spec's **Input** line keeps only that first line; the body is the
feature description and stays on the proposal ([spec-kit.md](spec-kit.md), row 2c). The mandatory `after_specify` hook (`/speckit-belay-spec-stage`,
[spec-kit.md](spec-kit.md), row 7) runs `stage <n> spec-in-progress --spec specs/NNN-slug --branch <branch>`.

**Pick-up of a ready-to-plan spec** (written in Claude Desktop): check out the branch `ready` names in a worktree, then
`/speckit-plan`. The `before_plan` hook points `.specify/feature.json` at the branch's spec, replacing a stale one; the mandatory `after_plan` hook
runs `stage <n> in-engineering …`, which locks the spec from Claude Desktop.

`stage` refuses (exit 2) anything but an open, non-bot proposal whose `spec.md` exists, and any move the stage table
does not allow (`stage_transition_refused`). Re-applying the stage it is already at, with the same branch, prints
`already <stage>` and exits 0. It never closes. Exit codes are the usual 0 / 2 / 3 / 4 / 5.

**Closing happens only on merge.** `feature-merged.yml` runs `scripts/feature-merged.mjs` on every push to `main`: when
the merged branch's spec names one open proposal, it posts the merge comment with the test declarations the feature
created, swaps in `status/merged` and closes the issue. A pull request that ships only part of the feature ends its
title with `[Partial Feature]`: its merge posts a "partly merged" comment and leaves the proposal open, and the one that
finishes it ends with `[Full Feature]`. A title with neither marker leaves the proposal open too (feature 023), and
`forge-pr.mjs open` refuses one on a branch whose spec comes from a proposal. The spec is found by the branch's name, else
its feature number, so every branch of the feature reaches it. The suite's passed/failed/skipped counts follow in a second
comment from that commit's `guardrails` run ([ci.md](ci.md)). A feature not started from a proposal is one log line,
exit 0. Never close a proposal with `update --state closed` or the web UI.

**`record-tests`** posts the test-declaration count on the proposal at the tasks template's first and second-to-last
tasks (`baseline`, and `close-out` with the delta since the merge base). With no proposal, or one that is not open, it
prints the counts and why nothing was posted, and exits 0; the template task records that and continues.

Rules for the assistant: the "Proposals" section of the
[forgejo-issues skill](../../.claude/skills/forgejo-issues/SKILL.md).

> **Until feature 016 (2026-11-28)** the `after_specify` hook ran `close-proposal <n> --spec specs/NNN-slug`, which
> closed the proposal with the comment ``Superseded by spec `specs/NNN-slug/` (branch `NNN-slug`).``. Proposals closed
> that way keep that comment; the verb is gone.

**Tasks to issues.** `/speckit-taskstoissues` mirrors a feature's `tasks.md` into its milestone: one
item per task, titled `T0NN: …`, deduplicated by task id across all pages, and chained with `dep` so
`ready` shows the next task. Running it again creates nothing for tasks that already have an item.
`tasks.md` stays authoritative; the items are a mirror for coordination. The skill is project-owned and
guarded by the Spec Kit gate ([spec-kit.md](spec-kit.md), row 6).

The skill runs `scripts/taskstoissues.mjs`, which does the whole fan-out through `backlog.mjs`:

```bash
node scripts/taskstoissues.mjs NNN-slug --dry-run   # reads only; lists what it would create
node scripts/taskstoissues.mjs NNN-slug             # milestone, creates, dependency chain
```

It defaults to `specs/NNN-slug/tasks.md` (`--tasks <path>` overrides it), labels each item `type/chore`
and `priority/p2`, and exits 0, 2 for a usage error, or the failing `backlog.mjs` command's exit code.
Its tests are `scripts/__tests__/taskstoissues.test.mjs`.

## Operating notes

- **Closure is an explicit, verified act.** Merge-time auto-closing (`closes #N`) is deliberately not
  used: it would bypass the verify-then-close discipline, and issue and pull-request numbers share one
  sequence here, so a mistyped `#N` in a commit message could close an unrelated item.
- **No bulk operations without an explicit instruction.** Item history lives in the forge's database, not
  in git — there is no `git revert` for a mass close. Forgejo keeps per-issue edit history, but undoing a
  mass mistake is tedious.
- **Projects boards have no API in this build.** Board state is invisible to the assistant; labels are
  the shared truth. Treating the board as authoritative would silently fork the state.

## Diagnosing

| Symptom | Cause |
| --- | --- |
| exit 3, names `FORGE_ISSUE_TOKEN` | write token absent or empty — often set after the terminal or editor was started |
| exit 4, names a token and a permission | granular scope refusal; the same token can return 200 elsewhere in the same second |
| exit 5, "could not reach the forge at …" | transport, not permissions. Check the base named in the message carries host **and port**, the network, and that the forge is up |
| exit 2, "No such label" | the name does not exist on the repository. Refused locally on purpose — the API would silently return the unfiltered set |
| exit 2, "item #N is BLOCKED" | 412 from the forge; unblock first (`dep N --blocked-by M --remove`) or close the blocker |
| a listing shows pull requests | `type=issues` was dropped; measured on a Forgejo 1.22 tracker, that turned 1 row into 143 |
