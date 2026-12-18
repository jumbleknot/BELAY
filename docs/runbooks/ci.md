# CI runbook: guardrails

BELAY's required CI is one Forgejo Actions workflow, [`.forgejo/workflows/guardrails.yml`](../../.forgejo/workflows/guardrails.yml). Branch protection on `main` requires it to pass. A second workflow, [`devcontainer-image.yml`](../../.forgejo/workflows/devcontainer-image.yml), publishes the dev-container toolchain image; it is not a merge check (see [below](#the-devcontainer-image-workflow)). This runbook covers:
- what the workflows run;
- how to run the same checks locally;
- how to read a failure;
- the runner and secret it needs;
- how `main` is protected.

## What guardrails runs

**Triggers:**
- every pull request;
- every push to `main`;
- manual dispatch ("Run workflow" in the Actions tab).

A push to a branch with an open PR runs once, through the `pull_request` event. A newer run for the same ref cancels an older one.

**Jobs.** Two jobs run side by side: `guardrails`, below, and `sast`, the static security scan (see [the SAST runbook](sast.md)). `sast` installs uv, scans with Semgrep and `pnpm audit`, and gates the result against `security/sast/allowlist.yaml`. It also runs the dependency bot's two PR checks (feature 011): `renovate.json` against Renovate's strict validator at the bot's pinned version, and `refresh-pin-checksum.mjs --verify-changed`, which fails a PR whose version-and-checksum pair disagrees with its release ([the dependency-bot runbook](renovate.md)).

**Steps.** The `guardrails` job runs:

1. Checkout.
2. The exact Node 26 release the workflow names, through `actions/setup-node`.
3. pnpm at exactly `package.json` `packageManager`, through `scripts/install-pnpm.sh`.
4. `pnpm install --frozen-lockfile`.
5. `pnpm nx run scripts:lint`:
   - the Spec Kit override gate, with its selftest;
   - the digest-coverage gate, with its selftest;
   - the secret-scan, redactor, digest and `ci-status` selftests;
   - the egress allowlist check (`node scripts/gen-egress-policy.mjs --check`), which validates `.devcontainer/egress-allowlist.json`.
   - the tree scans, each run as its own command after its selftest, so a failure names its gate:
     - `secret-scan.mjs`: no credential-shaped string in any tracked file. A finding names the file, line and rule, never the value.
     - `check-topology-scrub.mjs`: no real tailnet host (`*.ts.net`) in any tracked file. A host containing `tailnet` or `example` is a placeholder; use `<tailnet-host>` in prose.
     - `check-toolchain-consistency.mjs`: every Node pin is the same major and meets `engines.node`, every Node-running workflow job pins Node with `setup-node`, pnpm is named only by root `packageManager`, and `nx`, `@nx/*` and `@playwright/test` are exact versions.
     - `check-openwiki-okf.mjs`: the `openwiki/` bundle's front matter, links and `index.md` files, and V17, which fails a derived page whose source changed after its recorded `resource-sha256`. Fix with `node scripts/wiki-refresh.mjs --stale`, then `--diff` and `--record <page>`.
     - `check-no-inline-secrets.mjs`: no tracked compose file holds a literal credential, a password-bearing URL or an inline `${VAR:-default}` for a secret-shaped key. Use a pure `${VAR}` or a `*_FILE` secret file.
     - `check-no-argv-secrets.mjs`: no Maestro command line passes an environment argument (`--env` or `-e`) whose name contains KEY, PASSWORD, SECRET or TOKEN, because `ps` would expose its value. Pass secrets through Maestro's `MAESTRO_`-prefixed environment instead.
     - `check-override-consistency.mjs`: every keyed `pnpm-workspace.yaml` override (`pkg@<X: '>=X <N'`) has its key bound equal to its value floor, and its cap does not widen past the declared major. Raise both halves together. Every override, keyed or plain, needs an upper bound (feature 026): one that cannot be capped is listed in `security/dependencies/override-cap-exemptions.yaml` with a reason, a reviewed date and an owner, and a stale exemption fails.
     - `check-resource-naming.mjs`: compose volumes are `<context>-<role>-<engine>-data` (or `-logs` / `-snapshots`), networks end `-network` and are listed in the gate's `APPROVED_NETWORKS`, no name carries a compose-project underscore, and `container_name` equals the service key. A context is a project directory under `backend/`, `frontend/`, `agents/` or `mcp-servers/`, or an entry in the gate's `INFRASTRUCTURE_CONTEXTS`. Vendor bundles, retired keys and approved networks are lists in the gate. The approved-networks list is enforced even while empty, so the first named network fails until a one-line edit approves it; a network with no `name:` needs no entry.

     The last four guard surfaces BELAY does not have yet: compose files, Maestro and overrides. Each prints how many files or entries it examined, so a scan of nothing shows as 0, not as a silent pass.
     - `check-openwiki-governance.mjs`: `AGENTS.md` stays an index within its size budget, `CLAUDE.md` stays the shim, and every concept is either derived or listed in `openwiki/protected.yaml`.

   Every gate exits 0 when clean, 1 on a finding or a broken selftest, and 2 on bad arguments or unreadable input. Fix a finding in the file it names; never weaken the gate to pass.
6. `pnpm nx run scripts:test`, which runs every `scripts/__tests__/*.test.mjs` under Node's built-in coverage, then
   the coverage gate (`scripts/check-coverage.mjs`). It fails if any source module or the total is below 70% of
   lines, or a source module is missing from the report. The verdict is the step's last line, so the digest's
   tail carries it. The floor and any exceptions live in `scripts/coverage-policy.yaml` (feature 009).
7. `pnpm nx run pdlc:lint`: `node --check` over the `pdlc` server's modules and `mcpb validate` over its
   manifest (feature 014, [the pdlc runbook](pdlc.md)).
8. `pnpm nx run pdlc:test`: the server's unit and contract tests (the contract test speaks the real MCP protocol
   over the SDK's in-memory transport), then the same 70% coverage gate through
   `check-coverage.mjs --policy mcp-servers/pdlc/coverage-policy.yaml`.
9. Install `pwsh`: `node scripts/install-pwsh.mjs "$HOME/.local/pwsh"`, then put that folder on the `PATH`. It downloads
   PowerShell at the version pinned in `scripts/install-pwsh.mjs` (`PWSH_PIN`, 7.7.0, the dev container's version) and
   refuses bytes whose sha256 is not the pin. The runner image has no `pwsh` (measured 2026-11-27), and step 10 runs
   the target repository's real Spec Kit scripts (feature 016, decision M9). Renovate moves the pin with the dev
   container's; `refresh-pin-checksum.mjs pwsh` moves its sha256. About 10 seconds.
10. `pnpm nx run pdlc:integration`: real git against local bare repositories (clone, fast-forward, every copy
   refusal, and a whole spec lifecycle with BELAY's real Spec Kit scripts under `pwsh`), with no doubles and no forge.
11. The coverage gate, `node scripts/coverage-gate.mjs` (feature 025). It runs no test: it reads the `coverage/*-lines.lcov` reports steps
   6, 8 and 10 wrote through `scripts/lib/line-coverage.mjs`, because Node's own merged lcov marks a few lines
   differently from run to run. It fails when:
   - fewer than **80%** of the executable lines the PR adds or modifies, per project, were run by those steps. It lists
     each uncovered line: add a test that runs it;
   - a project's whole figure is below its recorded `totalFloor`;
   - the PR loosens a `coverage-policy.yaml` (a lower number, or a dropped pattern or report) without a new `decisions`
     entry;
   - a report is missing, a changed module is in no report, or an Nx project has no `coverage-policy.yaml`.

   On a push to `main` only the floors are judged. Blank and comment lines are left out, so its figures are lower than
   step 6's and step 8's, which count every line. `raise due` is a reminder to raise `totalFloor` at feature
   close-out, not a failure. A `node:coverage ignore` comment hides lines from it, so question one in review.
12. On a push to `main` only: post the merged commit's suite outcomes (feature 016). Steps 6, 8 and 10 each pass
   `--results=target/test-results/<target>.jsonl`, so their own run writes one line per test case, and this step runs
   `node scripts/feature-merged.mjs --outcomes target/test-results`. For a merge that came from a proposal it comments
   the passed, failed, skipped and todo counts per target on that proposal; otherwise it logs and does nothing. It runs
   no test, always exits 0 and is `continue-on-error`, so it can never change the job's result. A run cancelled by a
   later push does not reach it (measured: a cancelled job's `always()` steps do not run); see the `feature-merged`
   workflow below.
13. The failure digest. It always runs and never changes the job's result.

`pdlc:integration-forge`, the server's live tier against the real forge and the `ci-smoke` repository, is **not**
in CI: nothing in CI talks to a live forge. It is operator-run in the dev container, maps `FORGE_ISSUE_TOKEN` to
`PDLC_FORGE_TOKEN` at the point of use, and fails (never skips) when the token is unset.

Steps 3 to 11 run through `scripts/ci-log-step.sh`. That script keeps each step's exit code and mirrors its output to the per-step log the digest reads.

## Running it locally

```bash
pnpm install --frozen-lockfile     # once, and after any lockfile change
pnpm nx run scripts:lint           # gates and selftests
pnpm nx run scripts:test           # script unit tests, then the 70% line-coverage gate
pnpm nx run pdlc:lint              # the pdlc server: syntax and manifest
pnpm nx run pdlc:test              # the pdlc server: unit + contract tests, then its coverage gate
pnpm nx run pdlc:integration       # the pdlc server: real git
node scripts/coverage-gate.mjs --base origin/main   # after the three test targets: changed lines and floors
node scripts/check-speckit-overrides.mjs   # the Spec Kit gate alone; needs no install
```

Use pnpm only. `npm install` and `yarn` are refused by the `preinstall` hook.

## Reading a failure digest

When a guardrails job fails, the digest publishes:
- **On a pull request:** one comment per job that starts `<!-- ci-digest:job=guardrails -->`. It names the failing step and shows a redacted tail of that step's output. A later failure of the same job **edits** this comment rather than adding another.
- **On a push to `main`:** a commit status carrying the same summary.
- **Fuller evidence:** a bundle in the generic package `belay-ci-failures`, at version `<runId>--<job>`. The digest links to it.

To read it, use `ci-status` (see "Pull requests and CI status" below):

```bash
node scripts/ci-status.mjs failure --run <runId>          # the digest from the bundle
node scripts/ci-status.mjs failure --run <runId> --full   # every file in the bundle
```

Or fetch it by hand:

```bash
curl -fsS -H "Authorization: token $FORGE_TOKEN" \
  "http://<tailnet-host>:3000/api/packages/jumbleknot/generic/belay-ci-failures/<runId>--guardrails/bundle.json.gz" \
  | gunzip | less
```

Everything published goes through the fail-closed redactor first (`scripts/ci-digest-redact.mjs`). It rewrites credentials and the forge host, and withholds an excerpt entirely if anything credential-shaped survives. A digest that says **"Excerpt withheld"** means exactly that. Read the job log on the runner instead.

If the digest notes the **degraded channel**, `CI_DIGEST_TOKEN` was unavailable to that run. This happens, for example, on a ref that gets no secrets. The digest then used the run's own token, or printed itself inline in the job log.

## Runner

BELAY has two runners of its own, both **repository** runners registered for BELAY only under **Settings → Actions → Runners**. Each runs on the homelab host as its own Unix user, with that user's own rootless Docker daemon, and each runs one job at a time (item #92, 2026-11-28).

| Runner | Unix user | Label | What runs there |
| --- | --- | --- | --- |
| `ci-belay` | `belay-ci` | `belay:docker://node:26-bookworm` | every job, in a fresh container, pull requests included |
| `ci-belay-host` | `belay-host-ci` | `belay-host:host` | `devcontainer-image › build-publish` only, directly on the host |

The host-side setup (the users, their daemons and the systemd-user units) lives in MovieCollectionManager's server runbook, §7.5, because that repository owns the host.

- **Container jobs:** jobs use `runs-on: belay`. The runner maps it to `docker://node:26-bookworm`, so a job starts in a Node 26 container. `setup-node` still pins an exact 26.x.y in the workflow, the same in every workflow (`workflow-pins.guard.test.mjs`).
- **The one exception:** the `devcontainer-image` job runs on `ci-belay-host` (`runs-on: belay-host`), because building an image needs a Docker daemon and `ci-belay` deliberately has no host Docker access. That job runs on the host itself, so **it must never run pull-request code**: its triggers are push to `main`, manual dispatch and the weekly schedule only. `scripts/__tests__/devcontainer-image-workflow.guard.test.mjs` fails if a `pull_request` or `pull_request_target` trigger is added.
- **`DOCKER_HOST` is derived, never written down.** The Docker check step sets it to `unix:///run/user/$(id -u)/docker.sock`, the daemon of whichever user the runner runs as. Until item #92 it was a literal uid, which would have pointed the job at the old user's daemon after the move. The same guard fails a `/run/user/<number>` literal.
- **The retired label is `kvm`.** It belongs to the instance-wide runner that BELAY shared with MovieCollectionManager until item #92; that runner is now scoped to MovieCollectionManager. A BELAY job left on `runs-on: kvm` would wait for a runner for ever, with no failure to read. `scripts/__tests__/host-runner-shared-state.guard.test.mjs` fails any workflow that still names it.
- **A host job never leaves state behind, and never runs a tool from the runner user's home** (items #79, #84). Until item #92 the host runner ran as the same Unix user as MovieCollectionManager's runner, so the two shared one home folder, one Actions tool cache and one Docker daemon. Measured on 2026-11-25:
  - `build-publish` ran `install-pnpm.sh` as a global install into the shared Node, and MovieCollectionManager's jobs failed their pnpm version check (item #79).
  - The same job installed Trivy into the shared `~/.local/bin`, which MovieCollectionManager's host jobs also write and run. It left Trivy's database in the shared `~/.cache/trivy`, and `docker login` left BELAY's write-scoped registry token in the shared `~/.docker/config.json` (item #84).

  `belay-host-ci` is BELAY's alone now, but its home still outlives every job, so a fixed-path install would leak from one commit's job into the next. So every tool, cache and credential a host job creates still lives under `${{ runner.temp }}`: `PNPM_PREFIX` (`belay-pnpm`), `BELAY_TRIVY` (`belay-trivy`, with `TRIVY_CACHE_DIR` inside it) and `DOCKER_CONFIG` (`belay-docker`). The scan step refuses to run a `trivy` other than the job's own. One `if: always()` step removes all three. `scripts/lib/host-runner-rules.mjs` holds the rules and `scripts/__tests__/host-runner-shared-state.guard.test.mjs` proves each on a bad example, then holds every workflow's `belay-host` jobs to them. They fail:
  - a pnpm install without the prefix, `npm -g` and `corepack enable`;
  - a PATH entry outside `runner.temp`, and a Trivy install there;
  - Trivy without a private cache, and `docker login` without a private `DOCKER_CONFIG`;
  - `pnpm/action-setup`, and setup-node's `cache:`;
  - any command naming a home-folder path;
  - a private path that no `always()` step removes.
- **The Docker daemon is BELAY's alone.** Before item #92, MovieCollectionManager's host jobs pruned the shared daemon and could delete BELAY's build cache or freshly tagged image mid-run. That cannot happen any more. The cost is that `ci-belay-host` keeps its own build cache, so its first build after the move, or after its daemon is reset, is a cold one and takes noticeably longer.
- **Why its own runners:** the instance-wide runner is MovieCollectionManager's and runs one job at a time. BELAY's first run waited about 36 minutes behind it. The unique `belay` and `belay-host` labels keep the two repositories from queuing behind each other.
- **A run stays "Waiting for a runner with the following label: belay"** (or `belay-host`): that runner is offline. On the host, as its Unix user, run `systemctl --user status <unit>` and `journalctl --user -u <unit> -f`; the unit names are in MovieCollectionManager's server runbook, §7.5. `scripts/__tests__/guardrails-workflow.test.mjs` pins the `belay` label, so change it in the same commit as `runs-on`.

To recreate a runner:
1. Go to **Settings → Actions → Runners → Create new runner**, named `ci-belay` or `ci-belay-host`, and note the `--uuid` and the secret.
2. On the host, as that runner's Unix user (`belay-ci` or `belay-host-ci`), save the secret to a `runner-token` file in the runner's folder, mode 600.
3. Run `forgejo-runner daemon --url <forge url> --uuid <uuid> --token-url file://<runner folder>/runner-token --label <label>` from a systemd-user unit, where `<label>` is `belay:docker://node:26-bookworm` for `ci-belay` and `belay-host:host` for `ci-belay-host`. Never give one runner both labels, and never register a host label on `ci-belay` (see below).

**Runner security.** Pull-request code runs on these self-hosted runners.
- `ci-belay` registers only a `docker://` label, so every job runs in a fresh container that is removed when the job ends; nothing runs on the host. The one way out of that container is host Docker access. Pin it off explicitly rather than relying on the default:
  - run `./forgejo-runner generate-config > config.yaml`;
  - set `container.docker_host: "-"`;
  - add `--config <runner folder>/config.yaml` to the unit's `ExecStart`.
- `ci-belay-host` runs jobs on the host. A pull request **can** write `runs-on: belay-host`, and its workflow runs before any guard test can fail it, so no test in this repository prevents that. What bounds it is the host: **`ci-belay-host` runs as its own Unix user, `belay-host-ci`, with its own Docker daemon** (decided 2026-11-27, item #92). A host job therefore cannot reach the container jobs' daemon, read `ci-belay`'s token file, or touch MovieCollectionManager's runner. One user for both runners was the alternative; it would have left that boundary resting only on who can push.
- If this repository's runners ever run another repository's jobs, keep the same rule: one Unix user per repository and per kind of runner (container or host), never a shared one.

The repository is private, and Forgejo gives no secrets (`CI_DIGEST_TOKEN`) to fork PRs. Only the maintainer and the dependency bot can push. If collaborators or fork PRs are ever allowed, require approval before a fork's workflows run.

## The devcontainer-image workflow

[`.forgejo/workflows/devcontainer-image.yml`](../../.forgejo/workflows/devcontainer-image.yml) builds `.devcontainer/toolchain.Dockerfile` and pushes it to the forge's container registry as `belay-devcontainer:<commit sha>`. The dev container then uses it by digest (see [devcontainer.md](devcontainer.md)).

- **Triggers:** a push to `main` (only `main`: `branches: [main]`) that touches an image input (`.devcontainer/toolchain.Dockerfile`, `.devcontainer/Dockerfile`, the workflow itself, `scripts/install-pnpm.sh`, `scripts/devcontainer-image-gate.mjs`) or `package.json`; manual dispatch; and Fridays at 06:00 UTC. Never pull requests (see [Runner](#runner)).
- **The gate:** `scripts/devcontainer-image-gate.mjs` decides `build=true|false`. A `package.json` change builds only when its `packageManager` value moved, because the image installs pnpm at that pin. Anything it cannot establish (no `before` sha, an unreadable diff) builds. Dispatch and the schedule always build.
- **Configuration:** the repository variables `REGISTRY` (the registry host and port), `NS` (the owner) and `REGISTRY_USER`, and the secret `REGISTRY_TOKEN` (`write:package`). A missing one fails the build step with a message naming it.
- **The scan gates the push** (feature 010): after `Build`, the job installs the pinned Trivy and scans the built image
  from the local daemon. A fixable Critical with no allowlist entry fails the step, so `Push` never runs and no
  vulnerable digest is published. The report is uploaded as the `image-scan-report` artifact either way. See
  [image-scanning.md](image-scanning.md).
- **Dispatch on a branch:** `node scripts/forge-pr.mjs dispatch devcontainer-image.yml --ref <branch>`. A dispatched run posts no commit status, so follow it in the Actions tab.
- **Never dispatch over a queued push run (item #81).** A push run can wait before its runner picks it up: behind another BELAY job on the same one-job runner, or while that runner is offline. Before item #92 the host runner was shared, and waits of 20 minutes or more were measured. While it waits it is in `/actions/runs` but **not** in `/actions/tasks`, which lists only picked-up jobs. On 2026-11-25 a session read `/actions/tasks`, decided the merge of PR #80 had created no push run, and dispatched the builder. The `concurrency` group's `cancel-in-progress` cancelled the queued push run 143 in the same second the dispatch was created (run 147). The trigger was never broken. `forge-pr.mjs dispatch` now refuses while a run of the same workflow on the same branch is waiting, running or blocked; `--supersede` replaces it on purpose. To see whether a merge created a run: `/actions/runs?workflow_id=devcontainer-image.yml&page=1&limit=5`.
- **The result:** the job writes the digest-pinned reference to the step summary, which this forge cannot read back. Resolve the digest from the registry instead (the recipe is in [devcontainer.md](devcontainer.md)).
- **Failure digest:** the job ends with the standard failure-digest step, like every job here.

## The renovate workflow

[`.forgejo/workflows/renovate.yml`](../../.forgejo/workflows/renovate.yml) runs the dependency bot on the `belay`
runner. The security channel runs at 01:17, 07:17, 13:17 and 19:17 UTC, and the routine window on Wednesdays at 05:00
UTC. A dispatch is a dry run by default. It is not a merge check. Its record is the commit status `renovate/verdict`,
plus `renovate/mode` on a dispatch, and its failures reach the failure digest. Before every run, its `advisory-check`
job audits the whole repository (`dependency-advisory-check.mjs`) and posts `dependency-advisories` on `main`'s head:
`success`, `failure` (`findings=<n>`) or `error`. That status is never required; the bot runs unless the check was
cancelled. Everything else is in [the dependency-bot runbook](renovate.md).

## The dependency-automerge workflow

[`.forgejo/workflows/dependency-automerge.yml`](../../.forgejo/workflows/dependency-automerge.yml) runs the dependency
auto-merge controller (`scripts/dependency-automerge.mjs`, feature 026,
[ADR-0009](../decisions/ADR-0009-dependency-updates-merge-under-a-written-policy.md)) every 30 minutes on the `belay`
runner. It is the only automatic merger of dependency PRs: each pass merges at most one PR that the written policy
`.forgejo/dependency-automerge-policy.json` allows and whose required checks are green on its head, in the policy's
order, and records it on the ledger issue. A failed run on `main` after an automatic merge stops it
(`automerge/stopped`) until a run on `main` passes; a person pauses it with `automerge/paused`.

- **A dispatch is a dry run by default**: `node scripts/forge-pr.mjs dispatch dependency-automerge.yml --ref main`
  prints each open bot PR's verdict and what it would do, and writes nothing. The schedule is always live.
- **Its token** is `DEP_AUTOMERGE_TOKEN`, reaching the controller step only. Branch protection is the exception: it is
  read with `CI_DIGEST_TOKEN`, because Forgejo answers 403 on `/branch_protections` to anyone but a repository admin
  (measured in the first live window, 2026-12-16). No workflow that runs on pull requests may reference the merging
  token, and a scheduled workflow runs the copy on the default branch, so no PR can change the code that
  judges it.
- **No `pnpm install`**: the controller uses Node built-ins and repository files only.
- Its failures reach the failure digest. The procedure (pause, stop, recovery, the helpers) is in
  [the dependency-bot runbook](renovate.md#what-merges-itself-and-how).

## The renovate-health and branch-reaper workflows

These are the bot's health loop (feature 012), both on the `belay` runner and never on a pull request:
- [`.forgejo/workflows/renovate-health.yml`](../../.forgejo/workflows/renovate-health.yml) runs Wednesdays at 08:30
  UTC. It checks the lock-file refresh, then posts one comment on the `Dependency-bot health reports` issue.
- [`.forgejo/workflows/branch-reaper.yml`](../../.forgejo/workflows/branch-reaper.yml) runs daily at 03:30 UTC. It
  deletes merged, unused branches; a dispatch is a dry run unless `apply` is ticked.

The bot's own run fails its verdict when the weekly report is more than 8 days old. The details are in
[the dependency-bot runbook](renovate.md#the-health-loop).

## The security-heal workflow

[`.forgejo/workflows/security-heal.yml`](../../.forgejo/workflows/security-heal.yml) audits `main`'s pnpm lockfile
daily at 00:45 UTC, before the dependency bot's first security run ([ADR-0007](../decisions/ADR-0007-self-merging-dependency-fixes.md)).
A newly published advisory can hit a lockfile nothing touched. Before this job existed, the first anyone heard of one
was an unrelated PR failing `sast`. `scripts/security-heal.mjs` tries two mechanical fixes for each un-allowlisted
advisory, re-auditing after each:

1. an in-range refresh, `pnpm update -r --depth Infinity <pkg>`;
2. an override floor in `pnpm-workspace.yaml`, in the same major only, raising an existing floor for that package and
   major rather than adding a second one.

The fix goes to the branch `security-heal/sca` (force-pushed from `main` on each run, unless a person has pushed a
commit there: then the branch is left alone and the verdict reads `left alone: carries non-bot work`). The job opens or
updates one PR as the dependency bot, ending in the `<!-- security-heal -->` trailer. **The dependency auto-merge
controller merges it** under the policy's `security-heal` entry when `guardrails` and `sast` pass (feature 026; no
native auto-merge is scheduled). Close it to stop that. The bot's open PRs then rebase onto the fix.

What it cannot fix (no fixed release in the resolved major, or a nested workspace lockfile) gets **one backlog item per
advisory id**, titled `security-heal: <id> has no automatic fix` and labelled `type/bug` and `priority/p1`; an item
already open for the id gets nothing new. The run fails. A scan that could not run reads `unable to check` and files
nothing. An advisory the allowlist accepts is never touched. A dispatch is a dry run unless `dryRun` is unticked. The record of every run is the commit status
`security-heal/verdict` on `main`'s commit: `node scripts/ci-status.mjs status --sha <sha>`. To try it locally,
`node scripts/security-heal.mjs` (no `--apply`) makes the fix in your tree and pushes nothing.

## The feature-merged workflow

[`.forgejo/workflows/feature-merged.yml`](../../.forgejo/workflows/feature-merged.yml) closes a proposal when its
feature branch merges (feature 016). `feature-merged` is its own workflow and not a required check: it runs after the
merge, on every push to `main`, on the `belay` runner, in at most 5 minutes, and it runs **no tests**.

- It finds the merged pull request and its title (the forge's commit-to-PR lookup, or the merge commit's subject) and
  reads the one `Proposal #<n>` on the Input line of the branch's spec. The spec folder is the one named after the
  branch, else the one sharing its feature number (`scripts/lib/spec-for-branch.mjs`, feature 020), so every branch of
  a feature shipped in several pull requests reaches it; two candidates are refused. No marker: one log line, exit 0.
- **The title marker** decides what the merge does (`scripts/lib/title-marker.mjs`). `[Full Feature]` closes the
  proposal. `[Partial Feature]` posts one "partly merged" comment and leaves it open, labels unchanged; so does a title
  with **neither** marker, and its comment says so (feature 023, MCM's rule: a forgotten marker never closes a proposal
  early). `forge-pr.mjs open` refuses an unmarked title on a branch whose spec comes from a proposal.
- It counts the test declarations the feature created: `count-repo-metrics.mjs` at the merge commit minus its first
  parent (the checkout is `fetch-depth: 2`). A count it cannot read is written `unknown` with its reason, never 0.
- On a close, it posts the closing comment, swaps the issue's stage label to `status/merged`, and closes it. Comment first, so a
  re-run only completes what is missing.
- The whole suite's outcomes arrive separately, from step 11 of `guardrails`' own run on the same commit.
- Credential: the run token (measured 2026-11-27: it can comment on and close an issue in its own repository), with
  `CI_DIGEST_TOKEN` as the fallback on a 401 or 403.
- **Re-run** it from the Actions page with `workflow_dispatch` and the merge commit's `sha`, or check its comment first
  with `node scripts/feature-merged.mjs --sha <merge sha> --dry-run`, which writes nothing.
- Its own concurrency group never cancels a run in progress, because `guardrails`' runs on `main` cancel each other.

## The pdlc-release workflow

[`.forgejo/workflows/pdlc-release.yml`](../../.forgejo/workflows/pdlc-release.yml) publishes the `pdlc` server's two
install files as a forge release (backlog item #105). `pdlc-release` is its own workflow and not a required check: it
runs after the merge, on every push to `main`, on the `belay` runner, in at most 15 minutes.

- **The version check:** [`scripts/pdlc-release.mjs`](../../scripts/pdlc-release.mjs) `plan` compares
  `mcp-servers/pdlc/manifest.json`'s `version` at the push's `before` commit (else the first parent) and at this commit.
  Unchanged, or already released with both files: one log line, and the install, pack and publish steps are skipped. A
  version it cannot read on both sides releases nothing, with a warning; dispatch to release it.
- **The release:** `pdlc:pack` builds both files from this commit, then `publish` creates the release `pdlc-v<version>`
  on that commit (the notes name it) and attaches exactly `pdlc-<version>.mcpb` and `proposal-intake-<version>.zip`.
  It refuses when `mcp-servers/pdlc/package.json` (which names the files) disagrees with the manifest.
- **Idempotent:** a re-run for a released version changes nothing and exits 0. A partial release on the same commit
  gets only its missing file; a partial release on another commit is refused, because files built from a different
  commit are never attached.
- **Only the newest three are kept** (backlog item #126): after a publish, `prune` keeps the three highest
  `pdlc-v<semver>` versions (by version, not date; a release above its pre-releases) and the version just published,
  whatever its rank, so a rollback release is never deleted. Every other `pdlc-v<semver>` release is deleted, then its
  tag; its two files go with it. A release or tag of any other shape is never touched. A failed delete is a
  `::warning::` and the step still exits 0; the next publish tries again. Preview it with
  `node scripts/pdlc-release.mjs prune --sha <commit on main> --dry-run` (needs `GITHUB_TOKEN` set to a token that can
  read the repository). The count is `KEEP_RELEASES` in the script.
- **Credential:** the run token. `PDLC_RELEASE_TOKEN` (`write:repository`) is used only when the run token is refused
  with 401 or 403, and the failure names it when it is needed but unset. Whether the run token may delete a release
  and its tag is measured by the first run that has a fourth release to delete; a refusal there is the warning, naming
  the release.
- **First release, a missed one, or a re-run:** dispatch it on `main` (`node scripts/forge-pr.mjs dispatch
  pdlc-release.yml --ref main`), optionally with `sha=<full commit on main>`. A dispatch skips the version comparison but
  not the already-released check; from any other branch it does nothing.
- Its own concurrency group never cancels a run in progress, so two version bumps in quick succession queue.

## The registry-retention workflow

[`.forgejo/workflows/registry-retention.yml`](../../.forgejo/workflows/registry-retention.yml) runs
[`scripts/registry-retention.mjs`](../../scripts/registry-retention.mjs) against the forge's package
registry. It is not a merge check.

- **Triggers:** Sundays at 06:00 UTC, and manual dispatch with a boolean `apply` input. The schedule
  never deletes.
- **What it keeps:** the rules are in
  [`infrastructure-as-code/forgejo/registry-retention.yaml`](../../infrastructure-as-code/forgejo/registry-retention.yaml).
  - `belay-devcontainer`: the newest 4, or anything younger than 21 days, plus every digest under
    `protect:`.
  - `belay-ci-failures`: failure bundles, plus a durations-only version for every green job (feature 008).
    At least 325 versions and 45 days, the floor `ci-status durations` needs. The
    floor is 25 runs × 13 bundle-publishing jobs (guardrails, sast, devcontainer-image,
    registry-retention, image-scan, renovate, advisory-check, renovate-health, branch-reaper, feature-merged,
    pdlc-release, security-heal, dependency-automerge), so a new job that publishes a bundle makes the config fail until the number is raised.
  - A package the file does not list (another repository's, under the same owner) is reported and
    never deleted.
- **Deleting takes two keys.** `--apply` reaches the script only on a dispatch with `apply: true`, and
  the script refuses it (exit 2) unless the committed config says `mode: apply`. The config ships with
  `mode: report`.
- **Fail-safe exits:**
  - exit 5: a `protect:` digest is missing from the registry, and nothing is deleted;
  - `keep:unverified`: a manifest could not be read, so that package's children are all kept.
- **Locally:** with `FORGE_TOKEN` (`read:package`), `node scripts/registry-retention.mjs --package
  belay-devcontainer` prints the report. The forge address comes from `origin`.
- **The result:** the report is in the job log, and the non-keep rows are in the step summary.

## Secrets

| Name | Where | Scopes | Used by |
| --- | --- | --- | --- |
| `CI_DIGEST_TOKEN` | Repository **Settings → Actions → Secrets** | `write:issue`, `write:package`, `read:repository` | The failure-digest step; the weekly dependency-bot health report (`renovate-health.yml`, which also creates its tracking issue); the `security-heal` per-advisory backlog items; and, read-only, `/branch_protections` for that report, `branch-reaper.yml` and the `dependency-automerge` controller, because only a repository admin may read it: the run token and the merging account both get 403 there |
| `DEP_AUTOMERGE_TOKEN` | Repository **Settings → Actions → Secrets** | `write:repository`, `write:issue`, on the restricted `belay-automerge` account (a Write collaborator on this repository only, on no push allowlist) | The `dependency-automerge` controller step only: merging, the ledger issue, the `automerge/*` labels and the dashboard tick. Rotated every 90 days, and at once on suspected compromise ([renovate.md](renovate.md#the-token)) |
| `PDLC_RELEASE_TOKEN` | Repository **Settings → Actions → Secrets** | `write:repository` | Optional. The `pdlc-release` workflow's plan, publish and prune steps, only when the run token is refused with 401/403. Create it only if a run fails naming it |
| `REGISTRY_TOKEN` | Repository **Settings → Actions → Secrets** | `write:package` | The `devcontainer-image` push step only |
| `REGISTRY_CLEANUP_TOKEN` | Repository **Settings → Actions → Secrets** | `write:package` | The `registry-retention` report step only. Without it, the job fails loudly rather than reporting an empty registry |
| `RENOVATE_TOKEN` | Repository **Settings → Actions → Secrets** | `read:user`, `read:organization`, `write:repository`, `write:issue`, on the restricted `belay-renovate` account | The `renovate` workflow's preflight and run steps, and the `security-heal` heal step, where it is mapped to `SECURITY_HEAL_TOKEN` to push `security-heal/sca` and open its PR; the controller merges it ([ADR-0009](../decisions/ADR-0009-dependency-updates-merge-under-a-written-policy.md)). Without it, the renovate preflight fails the run by name ([renovate.md](renovate.md#the-token)) |
| `RENOVATE_GITHUB_COM_TOKEN` | Repository **Settings → Actions → Secrets** | a github.com fine-grained token: public-repository read, no permissions | Optional. Release and changelog lookups in the `renovate` run, past github.com's anonymous rate limit |

Guardrails needs no repository variables. If `CI_DIGEST_TOKEN` is missing or empty, the digest falls back to the run token, then to the job log. CI never fails because of it.

The `devcontainer-image` workflow also needs the repository **variables** `REGISTRY`, `NS` and `REGISTRY_USER` (see [above](#the-devcontainer-image-workflow)). They are topology, not secrets, so they live in variables rather than in git.

On your machine, CI doesn't need any of these:
- `scripts/ci-status.mjs` reads with `FORGE_TOKEN`, a read-only token with `read:repository`, `read:issue` and `read:package`.
- `scripts/forge-pr.mjs` writes (open, merge, dispatch) with the git credential stored for `origin`, through `git credential fill`.
- `scripts/backlog.mjs` writes issues with `FORGE_ISSUE_TOKEN` (`write:issue`), and reads with it or falls back to `FORGE_TOKEN` (see [backlog.md](backlog.md)).

None of these ever appear in command output.

## Pull requests and CI status

The whole loop runs from a terminal. Every feature's **Open the PR** task follows it:

```bash
git push origin HEAD:<branch>
node scripts/forge-pr.mjs open --head <branch> --title "<title>" --body-file <file>   # prints the PR number and URL
node scripts/ci-status.mjs watch --pr <n> --timeout 900                              # waits for the verdict
node scripts/forge-pr.mjs merge <n> --expect-head "$(git rev-parse HEAD)"            # merges only what was checked
```

A pull request that ships part of a proposal's feature ends its title with `[Partial Feature]`, and the one that
finishes it with `[Full Feature]`; see [the feature-merged workflow](#the-feature-merged-workflow). `open` refuses a
title with neither when the branch's spec comes from a proposal (feature 023): an unmarked merge would leave the
proposal open.

### `ci-status.mjs` (reads, `FORGE_TOKEN`)

| Command | What it does |
| --- | --- |
| `status --sha <sha> \| --pr <n> \| --branch <name> \| --run <id>` | Gives the merge verdict for that commit, against the checks branch protection on `main` requires. `--event push\|pull_request` narrows only what is displayed. |
| `watch <target> [--timeout <s>] [--required-only]` | Polls until the verdict is known. By default it also waits for non-required checks. |
| `failure <target> [--job <name>] [--full]` | Prints the failure digest from `belay-ci-failures`. `--full` prints every file in the bundle. |
| `durations [--job guardrails] [--runs <n>] [--propose]` | Lists per-step timings from recent runs. Every green job publishes its `step-durations.tsv` alone (feature 008), and every failure bundle carries one. |

| Exit | `status` / `watch` | `failure` |
| --- | --- | --- |
| 0 | mergeable | nothing failed |
| 1 | a required check failed | a failure was found and its evidence printed |
| 2 | bad arguments, or `FORGE_TOKEN` missing or lacking a scope (the message names the scope) | same |
| 3 | still waiting (never a failure); `watch` returns it at `--timeout` | — |

### `forge-pr.mjs` (writes, the git credential)

| Command | What it does |
| --- | --- |
| `open --head <branch> --title <t> --body-file <f> [--base main]` | Opens a PR from a pushed branch. A `refs/…` (AGit) head is refused, because its runs get no secrets. |
| `merge <n> --expect-head <full sha>` | Merges only when all three hold: the PR's head is that sha, `ci-status status` says mergeable, and the forge says mergeable. It then deletes the branch and prints the merge sha. |
| `dispatch <workflow.yml> --ref <branch> [--input k=v] [--supersede]` | Starts a `workflow_dispatch` run. That run posts **no** commit status, so follow it in the Actions tab or `/actions/runs?workflow_id=<workflow.yml>`. It refuses while a run of the same workflow on the same branch is waiting, running or blocked, because a `cancel-in-progress` workflow would cancel that run (item #81); `--supersede` dispatches anyway. A forge that cannot list runs is a refusal too. |

Exit codes: 0 done · 1 refused or failed · 2 bad arguments.

`forge-pr` reads the forge, owner and repository from `git remote get-url origin`, and asks `git credential fill` for that exact scheme and host. If the helper returns no password, it fails at once and names what it asked for.

## Branch protection for `main`

Do this once, after the first green guardrails run on a pull request. The status check only appears in the list once it has reported.

1. In BELAY, go to **Settings → Branches**, then **Add new rule**. Use rule name or pattern `main`.
2. **Push:** choose **Disable push**, so nobody pushes directly to `main`. Changes go through PRs.
3. **Status checks:** enable **Enable status check**, then add the guardrails context exactly as it appears on the PR's checks: `guardrails / guardrails (pull_request)`. This was recorded from the first green run, on PR #3, on 2026-11-22. `guardrails / sast (pull_request)` was added the same way after the `sast` job first reported green on a PR (feature 006), so a red `sast` blocks the merge.
4. Optional: enable **Block merge on outdated branch**, so a PR must include the latest `main` before it merges.
5. **Save rule**.

**Check it worked:**
- `git push origin HEAD:main` from any local commit is refused;
- a PR whose guardrails run failed shows merge blocked.

## Adding a job

Every job in every workflow under `.forgejo/workflows/` must end with the failure-digest step. That step needs `if: always()`, `continue-on-error: true`, and `CI_DIGEST_JOB_STATUS: ${{ job.status }}` in its env, as in `guardrails.yml`. `scripts/check-ci-digest-coverage.mjs` fails `scripts:lint` for any job without it.

Every other `run:` step must go through `scripts/ci-log-step.sh <step-name> <command>`, so a failure reaches the digest with its output.

A job that genuinely can't publish a digest may opt out with a marker line under the job header, above `steps:`, carrying a written reason. A single step that can't be wrapped uses `# ci-log-step-exempt: <reason>` on the line above it.

```yaml
  some-job:
    # ci-digest-exempt: <why this job cannot publish a digest>
    runs-on: ubuntu-latest
```

A blank reason is rejected.
