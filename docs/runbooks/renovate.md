# The dependency bot (Renovate)

BELAY runs a self-hosted Renovate as `.forgejo/workflows/renovate.yml`, against this repository only, as the
dedicated `belay-renovate` account ([ADR-0004](../decisions/ADR-0004-renovate-dependency-bot.md), feature 011). It
**proposes** updates as pull requests, and CI judges each bot PR like any other. **Renovate merges nothing.** The
dependency auto-merge controller (`.forgejo/workflows/dependency-automerge.yml`, every 30 minutes) merges a bot PR
only when the written policy `.forgejo/dependency-automerge-policy.json` allows it and `guardrails` and `sast` are
green, as the `belay-automerge` account
([ADR-0009](../decisions/ADR-0009-dependency-updates-merge-under-a-written-policy.md), feature 026, which supersedes
ADR-0007's self-merging tracks in part). Majors, Spec Kit, and anything the policy does not name still wait for a
human. Because BELAY is a dependency of other repositories, a merge here is a release to its consumers, so every
automatic merge is recorded, and one failed run on `main` stops them all.

The design and its measured reasons are in `specs/011-renovate-dependency-bot/research.md` (R1–R13). Most of them
were measured in MovieCollectionManager, which runs the same bot.

## What it does, and when

| When (UTC) | Run | What it may open |
| --- | --- | --- |
| 01:17, 07:17, 13:17, 19:17 every day | the **security channel** | PRs for a dependency with a published advisory and a fixed version (OSV). Labelled `security`. Routine updates defer: these times are outside the window. |
| Wednesday 05:00 | the **routine window** (`* 5 * * 3`, one clock hour) | at most **5** new PRs (`prHourlyLimit` = the policy's `routineCap`; one hour, because each further hour would be another 5: the controller starts runs inside the window), in the policy's `order`: the pin group, the lockstep groups, patch and minor, and the lock-file refresh **last**. At most 6 open at once (`prConcurrentLimit`). |

- **Everything is in UTC**, including `renovate.json`'s `timezone`, so daylight saving cannot move the window off its
  cron. MCM lost four weekly windows that way.
- **Cooling-off**: a release is proposed once it is **3 days** old, or **12 hours** old for a security fix. The worst
  case for a security fix is about 18 hours.
- **A digest update with no release date skips the cooling-off** (`timestamp-optional`, for Docker images and actions).
  Renovate would otherwise hold it for ever. It lands in the **pin group**, which the controller merges only when every
  changed line only changes a pin's value (`pinOnlyPaths`): each added line must replace a removed pin line and match
  it apart from versions and hashes, so a pin-shaped comment on a new command does not pass. An installer's
  `*_PIN` block moves its `version`, `asset` and `sha256` lines together; the `asset` line counts as a pin line when
  its file name carries the version, and only that version may change in it. A rename, or a file changed without a
  line diff, never merges itself.
- **Every major** waits for approval on the dashboard. Spec Kit waits for approval on every update.
- **The groups**: one **pin group** (action SHAs, digests and script pins), one **patch and minor** PR for npm, and
  the lockstep groups, one PR each: `node toolchain`, `nx`, `rust toolchain`, `uv` and `spec kit`.
  `check-toolchain-consistency.mjs` runs on every bot PR.
- **Lock-file maintenance** refreshes `pnpm-lock.yaml` in the window, so a transitive fix that a range already allows
  actually arrives.

`node scripts/check-renovate-config.mjs` holds all of this to rules C1–C13, in `scripts:test` and `scripts:lint`
(`specs/011-renovate-dependency-bot/contracts/renovate-config.md`). An edit that breaks the window, the limits, the
order, a group, a hold, a checksum pair or the policy's groups fails CI before it merges:
- **C1**: no `automerge` anywhere; the controller is the only automatic merger.
- **C4**: `prHourlyLimit` equals `routineCap`, every routine schedule spans one clock hour, `prPriority` follows the
  policy's `order`, and the lock file is lowest.
- **C7**: every `neverPackages` package waits for dashboard approval.
- **C8**: each version-and-checksum pair moves together, the guarded and refreshed tool sets are identical, and each
  pair's versions come from a source that lists only releases (`github-releases` or `custom.rustup-dist`), never
  git tags or crates.io, which can list a version before its checksum is published.
- **C10**: lockstep members and digest pins resolve to their own groups.
- **C12**: the renovate groups and the policy's eligible entries agree.
- **C13**: every base image pinned by digest is served from the digest record, or excluded.

## Reading the dashboard

The bot keeps one issue, **Dependency Dashboard**, labelled `status/bot-managed`. `node scripts/backlog.mjs ready`
never lists it as work.
- **Pending Approval**: majors and Spec Kit updates waiting for a tick.
- **Rate-Limited / Awaiting Schedule**: routine updates waiting for the next window or a free slot.
- **Pending Status Checks**: releases still inside their cooling-off.
- **Repository Problems**: a warning here is a real problem. The expected missing-timestamp message is remapped to
  info, so it does not appear.
- **Detected Dependencies**: what each manager sees. Check here first when a pin seems ignored.

**Ticking a checkbox is the only allowed interaction.** Never edit the issue's text, retitle it, relabel it or close
it: the bot owns it.

## Approving a held major

Tick its box under "Pending Approval". The next run opens the PR. That is the next security cron, within about six
hours, or a dispatch. One tick covers every member of its group. Review the major's breaking changes before merging.

For a **Spec Kit** PR, also run `specify integration upgrade` on the PR's branch before it merges
([spec-kit.md](spec-kit.md)). The raw version bump alone leaves the checked-in scripts behind the CLI.

## What merges itself, and how

- **The policy decides** (`.forgejo/dependency-automerge-policy.json`, schema `scripts/schemas/`). It names the
  accounts, the eligible entries (each a branch, an author role and update types), the merge `order`, the paths a PR
  may touch (`allowedPaths`, `pinOnlyPaths`, `deletionOnlyPaths`), what never merges itself (`neverAutomerge`,
  `neverPackages`) and `majors: never`. `scripts:lint` validates it; the policy file, the controller and its libraries
  are themselves in `neverAutomerge`, so no bot PR can change the rules it is judged by.
- **The controller merges** (`scripts/dependency-automerge.mjs`, every 30 minutes, as `belay-automerge` with
  `DEP_AUTOMERGE_TOKEN`). Each pass reads the policy and the ledger, back-fills a missing record, judges `main`'s run
  after the last automatic merge, reconciles the non-bot-work labels, recovers what it can (below), and then merges
  **at most one** PR: the first eligible one in `order` whose required checks are green on its current head and which
  is up to date with `main`. The lock-file refresh comes **last**, and waits while any other eligible PR is green,
  pending or waiting for a rebase.
- **`rebaseWhen: behind-base-branch`.** `main` merges only up-to-date branches. A behind PR is never merged; the
  controller ticks `rebase-branch=` for the next eligible PR in order, at most 3 times per update set, and dispatches
  one live bot run.
- **Recovery**: a failure the change did not cause (a measured signature in `scripts/lib/failure-cause.mjs`, read only
  from `accounts.ciDigest`'s digests) is retried once per update set and cause. A failure most bot PRs share is
  recorded once, and the PRs are re-requested when that check passes on `main`.
- **To stop one PR merging itself**, add a hold for that update (below). A PR you merge by hand is fine at any time.

## Pause and stop

The ledger issue ("Dependency automerge ledger", the policy's `ledgerItem`, labelled `status/bot-managed`) carries the
controller's state:

| State | How it gets there | What happens |
| --- | --- | --- |
| **running** | the default | one merge per pass |
| **waiting** | an automatic merge's run on `main` has not concluded | nothing merges until it does |
| **paused** | a person adds `automerge/paused` | nothing merges or recovers; remove the label to resume |
| **stopped** | `main` failed after an automatic merge; the controller adds `automerge/stopped` | nothing merges until a run on `main` passes, which clears the label |
| **off** | the ledger issue is closed | nothing at all |

A cancelled run on `main` is judged on `main`'s newest head, which descends from it. Each change of state is recorded
once in the ledger.

## The accounts and their jobs

The policy's `accounts` names each role once; no script carries a literal account name (a guard test enforces it).

| Role | Account | Its job |
| --- | --- | --- |
| `dependencyBot` | `belay-renovate` | opens and rebases the bot PRs (`RENOVATE_TOKEN`) |
| `securityHeal` | `belay-renovate` | pushes `security-heal/sca` and opens its PR (`SECURITY_HEAL_TOKEN`), committing with the email the forge holds for the account (`GET /user`), so the forge links the commit to it |
| `automerge` | `belay-automerge` | merges, writes the ledger, ticks the dashboard (`DEP_AUTOMERGE_TOKEN`) |
| `ciDigest` | the owner of `CI_DIGEST_TOKEN` | posts CI failure digests and the weekly health report |

The policy refuses `automerge` equal to `dependencyBot` or `securityHeal` (FR-013): the account that proposes never
merges. A PR from any other author is never eligible, however much it looks like a bot PR.

## The record of automatic merges

Every decision that changes something is a comment on the ledger issue, ending in a machine-readable trailer
(`scripts/lib/automerge-ledger.mjs`): `merged`, `main-run`, `skipped`, `retried`, `rebased`, `shared-failure`,
`re-requested` and `missing-record`. A `main-run` record states two things: `outcome`, the required checks (which
decide whether merging stops), and `combined`, every check on the commit (what the forge's red/green mark shows). "The
run on main … passed" alone is **not** "main is green": the sentence says whether main is green and names any optional
check that failed, and an optional failure never stops merging. **Only comments by `accounts.automerge` count**; anything else that looks like a
record, a person quoting one included, is ignored and listed in the weekly report. Never edit or delete a ledger
comment.

## The non-bot-work label

A person may push a fix to a bot branch. The controller labels such a PR `automerge/non-bot-work` (any commit whose
author or committer is not the bot, or has no account), and the label is the state: it comes back if removed by hand,
and goes when the bot rebuilds the branch. While it is on, the controller never ticks, retries or re-requests that
PR, because a tick regenerates the branch and drops the person's commit. A behind or conflicting labelled PR is
reported as needing a person. **It still merges when green.** `security-heal` likewise never force-pushes over a
person's commit on `security-heal/sca`.

**A commit email no account owns reads as a person's commit.** The forge links a commit to a login by its email; an
address no account holds leaves the login null, and a null login counts as non-bot work. The first heal PR (#152,
2026-12-16) committed as `@noreply.invalid`, so the controller labelled it and the heal left its own PR alone. Every
bot commit must carry the email the forge holds for its account.

## The helpers

`node scripts/dependency-batch.mjs` is the same code the controller runs, for people and agents
(`specs/026-dependency-update-parity/contracts/dependency-batch-cli.md`):

```bash
node scripts/dependency-batch.mjs select-waiting [--section rate-limited|awaiting-schedule|pending-status-checks|open-rebase]... [--branch <b>]... [--dry-run]
node scripts/dependency-batch.mjs merge-when-green <pr> [--timeout <s>] [--any-author] [--dry-run]
node scripts/dependency-batch.mjs wait-for-main (--sha <sha40> | --pr <n>) [--timeout <s>]
```

Exit codes are `ci-status.mjs`'s: **0** achieved, **1** failed, **2** usage or authentication, **3** still waiting
(never a failure). The last line is `outcome=<word> reason=<text>`. `select-waiting` never ticks Pending Approval and
skips non-bot-work PRs; a re-run writes nothing twice.

**Known limit (MCM #1260)**: when `accounts.ciDigest` is the owner's own account, a digest the owner posts or quotes by
hand counts as genuine. The controller cannot tell those apart.

## When a bot PR fails `sast`

The cause is almost always on `main`, not in the PR: an advisory published after the branch was cut (an in-range
refresh fixes it), or a dependency that now pins a vulnerable transitive (the downgrade gate prints the exact
override line to add). **Fix it on `main`, not on the bot branch.** The daily `security-heal` workflow does this
on its own when the fix is mechanical, and files one backlog item per advisory it cannot fix
([ci.md](ci.md#the-security-heal-workflow)). When most bot PRs fail the same check, the controller records it once as
a shared failure, and re-requests the PRs once that check passes on `main` (or `dependency-advisories` turns green).

## Bot pull requests: what not to do

- **Never close a bot PR by hand.** The bot reads a closed PR as "rejected" and never proposes that version again. The
  exception is lock-file maintenance, which is recreated. To stop an update, add a hold (below).
- **You may push a fix to a bot branch.** The PR is labelled `automerge/non-bot-work`, protected from rebases, and
  still merges when green (above). Do not tick "rebase" on it: Renovate would regenerate the branch and drop your
  commit. A bot PR that just needs rebasing does not need you: the controller ticks it.
- **Merge with branch deletion.** `forge-pr.mjs merge` deletes the head branch, and the repository deletes merged
  branches by default. A surviving bot branch is reused verbatim and opens an empty PR.
- Bot PRs need the same required checks as any PR, `guardrails` and `sast`. Majors, Spec Kit and anything the policy
  does not name need a human merge.

## Adding a pin

Every pinned version or digest in the tree must be **managed** or **excluded**. Rule C6 fails on anything else, naming
the file and line. The detectors are deliberately broad. They cover:
- action SHAs and `node-version:`;
- `FROM …@sha256:`;
- `package.json`;
- `*_PIN`, `*_VERSION`, `*_TOOLCHAIN` and `*_SHA256` constants in scripts;
- Dockerfile `ARG *_VERSION=`;
- versioned installer URLs;
- `--default-toolchain`;
- `speckit_version`.

- A built-in manager covers workflow actions, `node-version`, Dockerfile `FROM` tags and `package.json` with nothing
  to add. A `FROM` pinned by digest also needs a stamp ("The base-image digest record", rule C13).
- **For a constant in a script**, add a `customManagers` entry to `renovate.json`:
  - `customType: regex`;
  - `managerFilePatterns` in the `/regex/` form (never `fileMatch`, which renovate@41+ silently ignores);
  - a `matchStrings` entry with a `currentValue` group;
  - `depNameTemplate` and `datasourceTemplate`.

  C6 checks offline that the manager really captures the pin. A manager that captures nothing also fails.
- **For a pin the bot must not manage**, add an entry to `security/dependencies/unmanaged-pins.yaml`, with `file`,
  `match`, a `reason` of at least 20 characters, and `addedBy`. An entry that matches nothing fails as stale.
- **For a version with a sha256** (a downloaded binary), add a row to `CHECKSUM_PAIRS` in
  `scripts/refresh-pin-checksum.mjs`, a `postUpgradeTasks` rule, and the pin to `RENOVATE_ALLOWED_COMMANDS` in the
  workflow. Rule C8 checks all three.

## Version-and-checksum pairs

Trivy, rustup-init and cargo-audit are pinned by version **and** by the sha256 of their bytes. The bot moves the
version. Its post-upgrade task, `node scripts/refresh-pin-checksum.mjs <pin>`, then:
1. downloads that release;
2. hashes it;
3. writes the hash only if the publisher's own checksum agrees: Trivy's `checksums.txt`, rustup's `.sha256` file, or
   GitHub's release-API digest for cargo-audit.

The `sast` job then runs `refresh-pin-checksum.mjs --verify-changed` on every PR. A pair that disagrees cannot merge.

**Where each pair's versions come from** (rule C8): only from a source that lists a version once its release is
published. Trivy and pwsh use their GitHub releases. cargo-audit uses its GitHub releases on `rustsec/rustsec`
(`cargo-audit/v<version>`), not crates.io. rustup publishes only git tags, so it uses `custom.rustup-dist`, which reads
`https://static.rust-lang.org/rustup/release-stable.toml`, the file rustup's own self-update reads. A git tag can exist
days before its release: rustup 1.29.4 was tagged with no checksum and blocked the pin group (PR #167, item #173).

**The limitation** (research R7): when the post-upgrade task fails, Renovate still opens the PR, carrying an artifact
error. The PR cannot merge, because the required check fails. Do not close it by hand: the next run retries.

**What the agreement proves**: the publisher's checksum and the bytes come from the same origin. That catches a
corrupted or half-served download, not a compromised release. Review the sha256 change in the PR like any other line.

A manual bump is still allowed. Change the version, then run `node scripts/refresh-pin-checksum.mjs <pin>`.

## A base-image re-pin that discharges an allowlist entry

A bot PR that re-pins an image (for example `node:26-bookworm`) changes the digest an image-scan allowlist entry is
keyed to. The entry then matches no pinned image, and `check-allowlist-pins.mjs` fails `scripts:lint`
([image-scanning.md](image-scanning.md)). **This heals without a person** (feature 026 amendment, 2026-12-18):
- **Every Docker update runs `node scripts/discharge-allowlist.mjs`** as a post-upgrade task (`renovate.json`, held by
  rule C8). It deletes each allowlist entry whose image matches nothing in the tree's Dockerfiles, compose files and
  workflows, so the re-pin PR carries its own cleanup and passes the lint.
- **The controller merges such a PR only when `image-scan / sweep` passed on its head** (policy
  `extraRequiredContexts`). A clean sweep proves the new image no longer carries what the entry excused. A pending
  sweep waits; a failed one is left for a person, who decides whether the finding needs a new, justified entry.
- **Rule C6 does not read the allowlist.** Its `image:` lines are scanner keys, not installs, and
  `check-allowlist-pins.mjs` already ties each to a pin. An exclusion for them in `unmanaged-pins.yaml` went stale as
  soon as the discharge emptied the list, which failed `scripts:lint` on the re-pin PR itself (rehearsed 2026-12-20).
- The `linux-libc-dev` upgrade layer in `.devcontainer/toolchain.Dockerfile` stays: it is harmless once the base
  carries the fix, and a person removes it when convenient.

If the discharge cannot read the allowlist (an item not in the house shape, `- image: '…'` first), it changes nothing
and exits 2, and Renovate reports the failed post-upgrade task on the PR.

## The base-image digest record

Renovate knows only a tag's current digest, and ages it from its push. A tag rebuilt inside the 3-day cooling-off
restarts the clock, so a fix could wait for ever (`node:26-bookworm` was rebuilt twice in two days in 2026-12). So the
bot writes digests down as they appear, and proposes the **newest recorded one that is at least 3 days old**
(feature 026, Story 11; MCM's feature 121 is the same design).

- **The record** is the branch `renovate-digest-record`, one JSON file per image tag. The `Record base-image digests`
  step of `renovate.yml` (`scripts/digest-recorder.mjs`) appends to it before every bot run. Never edit, merge or delete
  the branch: a tag's past digests cannot be looked up again.
- **The stamp** is the `# renovate-matured: <YYYYMMDDHHMMSS>` line directly above a pinned `FROM`. Renovate orders
  digests by it and moves both lines together.
- **A re-pin takes the usual path**: the pin group, the allowlist discharge, and a required `image-scan / sweep`.

**To pin a new base image by digest:** write the stamp above it (the digest's push time in UTC, or any earlier time),
and add the image to the rule in `renovate.json` that turns off the built-in `digest` update. Rule C13 names whatever is
missing. An image the recorder cannot read goes in `security/dependencies/unmanaged-pins.yaml`.

**If you change a digest by hand**, set its stamp too. A stamp that is too old is harmless. One that is too new hides
newer digests until they pass it.

**When it goes wrong.** A recorder failure never stops the bot, and the weekly report names it:

| The report or log says | Do |
| --- | --- |
| `could not record an image` | Nothing, if the next run worked: a registry was unreachable for one run. |
| `no run for Nh` or `unreadable` | Read the step's log in the latest `renovate` run. |
| `recent commits are not all …'s` | Someone else committed to the branch. Nothing is recorded or proposed from it until you have reviewed that commit and removed it from the branch. |

**One-time owner step**, after the first run has created the branch: Settings → Branches → add a rule for
`renovate-digest-record`, with push restricted to `belay-renovate` and force push off. Without it the recorder's author
check is the only guard, and a commit made under the bot's email would pass that.

**To look without writing:** `node scripts/digest-recorder.mjs record --dry-run` needs no credential.

## Holds

A hold is a `packageRules` entry that sets `enabled: false`, `allowedVersions` or `ignoreDeps`. Its `description`
must carry `Why:`, a backlog reference (`item #N`) and `Re-check:`. Rule C7 fails a hold that lacks any of the three.
Today's holds:
- **`actions/upload-artifact` below v4**: Forgejo rejects v4 with `GHESNotSupportedError`. Tracked as item #62.
- **`engines.node`**: the toolchain floor, raised by hand. Decided in item #47.
- **`belay-devcontainer`**: the image BELAY builds itself. Decided in item #47.
- **`node` digest updates**: the digest record proposes them instead (Story 11, item #147).

## Running it by hand

```bash
node scripts/forge-pr.mjs dispatch renovate.yml --ref main            # a DRY RUN: creates nothing
```

- A dispatch **defaults to a dry run**. To dispatch a live run, set `dryRun` to false in the Actions UI, and only with
  the maintainer's go-ahead.
- The forge API shows neither a step's resolved expression nor its log. So the run posts two commit statuses on the
  commit it ran on, readable with `node scripts/ci-status.mjs status --sha <sha>`:
  - **`renovate/mode`**, on a dispatch: `DRY RUN (creates nothing)` or `LIVE`;
  - **`renovate/verdict`**, on every run: `✅ renovate run: done, N PR(s) created; lock file: <result>; health report:
    <state>`, or `❌` and the reason. The lock-file result is Renovate's own, for the lock-file-maintenance branch;
    the weekly health check reads it. The health-report state is the watchdog (see [The health loop](#the-health-loop)),
    and a stale report fails the verdict.
- The log is uploaded as the `renovate-log` artifact for 7 days.

**The verdict is the run's authority, not Renovate's exit code.** The run fails, through the failure digest, when any
of these is true:
- the preflight finds `RENOVATE_TOKEN` empty, or `GET /api/v1/user` refuses it;
- the strict validator rejects `renovate.json`;
- the log has an ERROR;
- a WARN reports a refused lookup or credential (`Failed to look up`, 401/403);
- the repository never finished `done`, `no-work` or `not-scheduled`;
- there is no log at all.

**Validating locally**: always pass `--ignore-scripts`.

```bash
npx --yes --ignore-scripts --package renovate@<version> -- renovate-config-validator --strict --no-global renovate.json
```

Without it, the install compiles Renovate's `re2` dependency from source and can hang the dev container (item #179,
2026-12-23). re2's prebuilt binary needs glibc 2.38 and the image's Debian 12 has 2.36, so it downloads, fails to load,
and falls back to `node-gyp -j max`: one compiler per CPU, 20 of them, against a 5 GiB cap. To recover from one, see
[devcontainer.md](devcontainer.md#traps-1).

With the flag, the run was measured at 81 s and a 1.3 GB peak (`renovate@44.264.1`). It prints a stack trace about the
missing re2 binary and then validates. Whether it accepts a regex that re2 would reject is not tested, so the `sast` job,
which validates on the runner on every PR, stays the authority.

## The health loop

The bot is not done until its health loop is (ADR-0004). A bot that silently stops is worse than no bot, because you
believe you are covered. Feature 012 adds three checks, and they and the bot watch each other.

| What | When (UTC) | Proves |
| --- | --- | --- |
| `renovate-health.yml`, step 1: `check-lockfile-refresh.mjs` | Wednesday 08:30 | that a bot run started inside the routine window, and what Renovate said happened to lock-file maintenance in it. It reads **that run's own** `renovate/verdict`, chosen by the status's run link: a later run on an unchanged `main` posts to the same commit, and the newest verdict there is not the window's |
| `renovate-health.yml`, step 2: `renovate-health.mjs` | Wednesday 08:30 | dashboard problems, bot-branch state, blocked bot PRs and the lock-file verdict, posted as **one comment** on the tracking issue |
| the watchdog step in `renovate.yml` (`--check-freshness`) | every bot run | that the newest weekly report is at most 8 days old |
| `branch-reaper.yml` (`reap-merged-branches.mjs`) | daily 03:30 | that no merged, unused branch is left for the bot to reuse |

**The tracking issue** is titled `Dependency-bot health reports` and labelled `status/bot-managed`, so `backlog.mjs
ready` hides it. The job creates it if it is missing, with this description (kept equal to `TRACKING_BODY` in
`scripts/renovate-health.mjs`):

> The dependency bot's weekly health report (feature 012). `.forgejo/workflows/renovate-health.yml` posts one comment
> here every Wednesday after the routine window: four short lines when healthy, one line per finding otherwise.
>
> **A week with no comment means the health job itself stopped.** The bot's own run checks this, and fails its
> `renovate/verdict` when the newest report is more than 8 days old. See docs/runbooks/renovate.md, "The health loop".
>
> Never close or relabel this issue: it is bot-managed, and `backlog.mjs ready` deliberately hides it.

**Reading a report.** A healthy week is four lines (feature 026, contracts/weekly-report.md):

```text
✅ <date> healthy: dashboard 0 problems · N bot branches active · M/7 open PRs, none blocked · lock file <state> · merging running, K merged (all main runs passed) · routine R/5 · waiting W (−2) · node:26-bookworm pinned Nd old, newest recorded Nd, newest past the cooling-off Nd
Ignored for who posted them this week: none
Bot pull requests carrying non-bot work: none
<!-- renovate-health: waiting=W routine=R -->
```

The trailer is what the next report reads its waiting trend from, and only from a report `accounts.ciDigest` posted.
Otherwise there is a header and one line per finding, in this order: shared failure, waiting, the advisory check,
the merging state, each automatic merge, routine against the cap, then the findings below. The two always-present
lines and the trailer follow.

| Finding | What it means | What to do |
| --- | --- | --- |
| `shared failure: N of M bot PRs fail <context> (since <date>)` | most bot PRs fail the same required check, so the cause is on `main` or in a shared service, not in the updates | fix it on `main`; the controller re-requests the PRs once the context passes there |
| `waiting: N updates (+k since <date>)` | how many updates wait on the bot's own limits (Rate-Limited, Awaiting Schedule), against last week | a rising count means the cap or the schedule is too tight; `dependency-batch.mjs select-waiting` ticks them by hand |
| `advisory check before the window: failed (n findings)` or `not available` | the repo-wide audit before the bot ran found advisories, or did not run; absent is never a pass | read the `advisory-check` job of the last `renovate` run; `security-heal` files one item per unfixable advisory |
| `merging paused/stopped/off for <duration> (<reason>)` | the auto-merge controller is not merging | paused: a person removes `automerge/paused`. stopped: fix `main`; a passing run clears it. off: the ledger issue is closed |
| `merged #n <entry> → main run failed` | an automatic merge broke `main` | the controller has already stopped; fix `main` |
| `routine N/5 · exceeded: …; opened: #…` | the window opened more PRs than the cap. It counts every PR the bot opened since the window started, merged or not, except security fixes | read C4: the window must be one clock hour; check for a run that the schedule did not expect |
| `still draining: #n <entry>, …` | the report ran while PRs the window opened were still open and not blocked, so it describes an unfinished window | nothing; the controller is still merging. A lock file shown as `draining (#n)` is not starved |
| `digest record: …` | a recorder run failed, none ran for over 26 hours, or the record cannot be read | see "The base-image digest record" |
| `dashboard problem: WARN…/ERROR…` | the bot logged a repository problem, such as a refused lookup or a manager that died | read the dashboard's "Repository problems", and fix the cause (a missing toolchain, a token scope, a registry) |
| `empty: renovate/x (PR #n adds nothing to main)` | a merged bot branch was reused, and the PR is empty | merge-close it the normal way, and check the head branch is deleted (the reaper does this daily) |
| `stale: renovate/x` | a merged bot branch with no PR survives, and the bot will reuse it | let the reaper delete it, or dispatch the reaper with `apply` |
| `unknown ancestry: renovate/x` | git could not say whether it is in `main` | check the job checked out full history |
| `blocked: PR #n … · failing: <checks>` | a bot PR's required checks are red | read its failure digest (`ci-status.mjs failure --pr <n>`), and fix the update or hold it |
| `lock file <state>: …` | the lock-file channel did not deliver in the last window | `no-window-run`: the window cron never ran. `not-scheduled`: the window and the schedule disagree. `starved`: the PR budget ran out first. `forced`: only a dashboard tick produced it. `unknown`: read the line |
| `dashboard not found` | no open `Dependency Dashboard` labelled `status/bot-managed` | check the bot's last run, and never close the dashboard |
| `branch protection unreadable` | blocked PRs could not be judged | check the run token's access to `/branch_protections` |
| `tracking issue was closed` | someone closed the report issue | reopen it: reports still post there |

A **failure comment** (`❌ <date> could not read …`) means the job could not read its inputs. The job is red, and the
comment carries no report marker, so the watchdog does not count it as a report.

**A missing week.** If no report is newer than 8 days, the next bot run's `renovate/verdict` fails with `health report:
stale <N>d`. A tracking issue deleted after reports existed reads `missing`, which fails too. Look at the
`renovate-health` workflow's runs: a schedule that stopped, a failed run, or a missing secret.

**The reaper** deletes a remote branch only when all of these hold:
- it is not `main`, and matches no branch-protection rule;
- it is not the head of an open PR;
- it is merged into `main`;
- it is **not** on `main`'s first-parent history, because a branch just created from `main` would be;
- its tip is at least 6 hours old.

A short or unreadable listing deletes nothing. A scheduled run deletes; a dispatch is a dry run unless `apply` is
ticked.

**Tokens.** The run's own token does every read and the delete, which is a leased `git push`. The one exception is
`/branch_protections`: the run token gets HTTP 403 there (measured 2026-11-24), so both the reaper and the health
report read it with `CI_DIGEST_TOKEN`. Without that secret, the reaper deletes nothing and fails, and the report shows
`branch protection unreadable`.

```bash
node scripts/forge-pr.mjs dispatch branch-reaper.yml --ref main                     # dry run: lists keep / would reap
node scripts/forge-pr.mjs dispatch branch-reaper.yml --ref main --input apply=true  # deletes
node scripts/reap-merged-branches.mjs                                                # the same dry run locally
```

A fast-forward or squash merge is never reaped. That is the safe direction, and BELAY merges with merge commits.

## The bot's version

`RENOVATE_VERSION` in `scripts/check-renovate-config.mjs` is the exact version both workflows run, installed with
`npx --before` three days ago. A custom manager manages it, so the bot proposes its own upgrade. That PR's `sast`
validator step runs the **new** version against `renovate.json` before anything uses it. Also check the new
release's `engines.node` against the workflow's `node-version`. MCM measured a minor release raising it.

## The platform

The workflow runs Renovate with `RENOVATE_PLATFORM: forgejo`. Until item #70 it used `gitea`, which logged
`Detected Forgejo instance, please use 'forgejo' platform instead` on every run. Renovate's docs say Forgejo support
will be removed from the `gitea` platform. A bot PR that raised `RENOVATE_VERSION` past that release would pass CI and
then fail its first run.

The two platforms share one implementation (`createPlatform` in Renovate's gitea module). They keep separate
config, caches and host types:

- **Host type `forgejo`.** A `hostRules` entry keyed on `gitea` would no longer apply. BELAY has none, because the
  token comes from `RENOVATE_TOKEN`. Key any future host rule for the forge on `forgejo`.
- **The repository cache started empty** at the switch, so that first run could rebase open bot PRs once.
- **Upstream tested the `forgejo` path against Forgejo 16.** This forge runs 15.0.3. Its version checks pass. Native
  automerge is no longer used (ADR-0009): the controller merges.

## The token

`belay-renovate` is a **restricted** Forgejo user with **Write** access to this repository only. Its token is the
repository Actions secret `RENOVATE_TOKEN`, and it is never in the dev container. Its scopes are `read:user`,
`read:organization`, `write:repository` and `write:issue`. MCM measured that each is needed: a missing one shows as a
403 on that one call, which the verdict reports.

The optional `RENOVATE_GITHUB_COM_TOKEN` is a github.com fine-grained token with public-repository read and no
permissions. It lifts the anonymous 60-requests-an-hour limit on release lookups, which is shared with MCM's bot on
the same runner.

**To rotate the token:**
1. Sign in as `belay-renovate` and go to Settings → Applications.
2. Generate a new token with the same scopes.
3. Replace the `RENOVATE_TOKEN` secret (Settings → Actions → Secrets).
4. Delete the old token.
5. Dispatch a dry run: its preflight proves the new token, and that it belongs to `accounts.dependencyBot`.

The full first-time setup is in `specs/011-renovate-dependency-bot/quickstart.md` §2.

**The merging account.** `belay-automerge` is a **restricted** Forgejo user, a Write collaborator on this repository
only, on no push allowlist, with its own email. Its token is the Actions secret `DEP_AUTOMERGE_TOKEN`, used by
`dependency-automerge.yml` alone, with `write:repository` (merge, read the required checks) and `write:issue` (the
ledger, the labels, the dashboard tick). It is rotated **every 90 days**, and at once on suspected compromise:
1. Sign in as `belay-automerge` and go to Settings → Applications.
2. Generate a new token with the same scopes.
3. Replace the `DEP_AUTOMERGE_TOKEN` secret.
4. Delete the old token.
5. Dispatch the controller as a dry run (`node scripts/forge-pr.mjs dispatch dependency-automerge.yml --ref main`): its
   log shows the required set and each open bot PR's verdict, or a `skipped` reason naming what the token could not
   read.

The first-time setup is in `specs/026-dependency-update-parity/quickstart.md` §0.
