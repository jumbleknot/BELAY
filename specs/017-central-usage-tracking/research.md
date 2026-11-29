# Research: Central session usage tracking

**Feature**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md) | **Date**: 2026-11-29

What the tracker is today was read from MCM's `main` on 2026-11-29 (MCM feature 105: `scripts/cc-usage.mjs`,
`scripts/lib/cc-usage/`, `.claude/settings.json`, `.claude/skills/usage/SKILL.md`,
`infrastructure-as-code/docker/dev-usage/`, `docs/runbooks/dev-usage.md`). Nothing here was run against the store.

## R1. What moves, and what stays in MCM

**Decision**: These move to BELAY:
- the CLI (`cc-usage.mjs`) and its library (`scripts/lib/cc-usage/`, 22 modules);
- the weights file (`cc-usage-weights.json`);
- the `usage` skill;
- the tracker's tests and fixtures (`scripts/__tests__/cc-usage-*`, `fixtures/cc-usage/`, 23 files).

These stay in MCM:
- the store stack (`infrastructure-as-code/docker/dev-usage/`: compose files, schema SQL, store contract tests);
- the Grafana provisioning;
- the operator's store runbook sections (Keycloak client, deploy, restore).

**Rationale**: The operator confirmed that the existing store stays where it is and is shared (spec Clarifications,
2026-11-29). The store is infrastructure the tracker talks to, not the tracker's source, so FR-001 is met with the
store's definition still in MCM. The tracker's contract with the store (`contracts/store-http.md` in MCM 105) becomes
a BELAY contract, because BELAY is now the client that must honour it.

**Alternatives considered**: Moving the store stack to BELAY as well was rejected. It would move a deployed production
service with its data, which the confirmed assumptions rule out, and BELAY has no deploy path for it.

## R2. Runtime: zero dependencies, so nothing to install but the tracker itself

**Decision**: The tracker stays a zero-runtime-dependency Node ESM program: Node built-ins and the global `fetch`. It
uses two shared helpers, `lib/argv-contract.mjs` and `lib/is-main.mjs`. Both already exist in BELAY's `scripts/lib/`;
the move brings in the tracker's own copies, so the package does not reach into `scripts/`.

**Rationale**: MCM 105 chose zero runtime dependencies (`cc-usage.mjs` header), and that is what makes a single
install step possible without dependency resolution in each consuming container.

**Alternatives considered**: None; changing the runtime would contradict FR-011 (same behaviour) for no gain.

## R3. Repository attribution

**Decision**: Each session record carries a `repository`: the forge repository's name, taken from the session's
starting checkout's `origin` remote with only the last path segment kept (for example `BELAY`, `mcm`). When there is
no `origin`, the fallback is the `projects/` directory name's last segment. Every feature record carries the same
field, and a feature's identity becomes `<repository>:<branch>@<date>`, since the same branch name can
exist in two repositories (both number their features from `001`). Sessions recorded before the move get `mcm` from the store migration (R7).

**Rationale**:
- MCM 105 records `project_dir`, `starting_worktree` and `starting_branch`, but not the repository.
- `project_dir` is not reliable for attribution, because worktrees live under `/home/coder/worktrees/<slug>` for every
  repository.
- The remote's last segment is the same name the forge uses. It is not a host or a path, so it passes the privacy
  rule (FR-004; MCM's `privacy-shape.mjs` allowlist gets one new field per table).

**Alternatives considered**:
- The `projects/` directory name alone: wrong for worktrees.
- A per-repository setting in the install step: it would have to be maintained in each repository, against FR-009.

## R4. History questions scope to the asking repository by default

**Decision**: Every history command (`sessions`, `trend`, `compare`, `feature`, `features`, `findings`) filters on the
current checkout's repository (resolved as in R3). A new `--repo <name,name|all>` flag widens the scope, and rows
gain a `repository` column whenever more than one repository is in scope. `now` is unchanged, since it reads only the
current session.

**Rationale**: Spec FR-007 and SC-004, and proposal criterion 4 ("default behavior is to just return sessions from
queried repository").

**Alternatives considered**: An environment variable for the default scope was rejected as per-repository
configuration.

## R5. Configuration names

**Decision**: The tracker reads neutral names:
- `CC_USAGE_INGEST_URL`, `CC_USAGE_TOKEN_URL` and `CC_USAGE_CLIENT_SECRET` (today `MCM_USAGE_*`);
- `CC_USAGE_FORGE_TOKEN` (today `MCM_FORGE_TOKEN`).

It falls back to the `MCM_*` names when the new name is unset, so MCM keeps working through the move without a
same-day secrets change. The fallback is removed by a later change, once MCM's container provides the new names.
BELAY's container provides only the new names, through its existing secrets-env generation
(`.devcontainer/gen-container-secrets-env.sh`). No value is ever committed.

**Rationale**: The secrets posture (AGENTS.md) and FR-011 (no behaviour change while MCM migrates).

**Alternatives considered**:
- Keeping the `MCM_` names everywhere: misleading in BELAY and in later repositories.
- A hard rename: it would break MCM capture on the day the code moves.

## R6. Reaching the store from BELAY's sandbox (to measure at implementation start)

**Decision**: The first implementation task measures, from BELAY's dev container, whether the store's ingest and token
endpoints are reachable. Like the forge, they are tailnet services: BELAY's egress allowlist injects the forge host at
runtime and never lists a tailnet address (`$mustNeverAppearHere`). If they are blocked, the fix goes through the same
runtime injection, never a committed tailnet address.

**Rationale**: The measurement cannot be made from a plan. Recording it as the first task keeps "it can't run here" a
measured statement (AGENTS.md).

**Alternatives considered**: None.

## R7. Keeping MCM's history

**Decision**:
- An idempotent store migration adds a nullable `repository` column to `usage.sessions` and `usage.features`, and sets
  it to `mcm` on every row recorded before the move.
- The migration is written in MCM's schema folder (the store stays in MCM, R1), and is applied before any
  BELAY-installed tracker ships.
- Feature ids stored before the move keep their old form; the new form applies to features first seen after it.
- SC-003 is checked by snapshotting every session's totals from the store's total views before the migration and
  comparing them after.

**Rationale**:
- Adding a column changes no token count, so totals cannot move.
- The snapshot comparison turns "same totals" into a measured result.
- Rewriting old feature ids would break `compare` references people may have kept.

**Alternatives considered**: Backfilling from the transcripts still on the volume was rejected: the store is the
history of record, and transcripts are pruned.

## R8. Hook and skill registration without tracker files in the repository

**Decision**: The install step registers the three hooks (`SessionStart`, `Stop`, `SessionEnd`, with MCM's async and
timeout settings) and the `usage` skill at the user level, in `$CLAUDE_CONFIG_DIR`. Consuming repositories then carry
no hook command and no skill file. Hooks call an installed `cc-usage` command, not `$CLAUDE_PROJECT_DIR/scripts/...`.
The install merges, never overwrites, existing user settings, and running it twice changes nothing.

**Rationale**: FR-009 requires one install step with no tracker code copied in. A repository-level hook line pointing
at a path inside the repository is exactly the copy the proposal removes.

**Alternatives considered**: Keeping the hooks in each repository's `.claude/settings.json` was rejected. It is one
more per-repository edit, and it breaks when the command's location changes.

## R9. How the tracker is published from BELAY: OPEN DECISION (maintainer; ADR)

The operator scoped this feature to spec and plan, and this choice is structural (AGENTS.md: a new build or publish
path needs the maintainer's yes and an ADR). **It is not decided here.** It blocks US4's tasks only; R1 to R8 do not
depend on it.

All four options below fit R2, R5 and R8. A newer tracker reaches a repository on its next dev-container rebuild, the
meaning the operator confirmed for "automatically".

| Option | One install step in the consuming repository | How an update arrives | Cost and risk |
| --- | --- | --- | --- |
| **A. Package in the forge's package registry** (npm-compatible), built and published by BELAY CI when its version changes | A line in the dev-container image installing `cc-usage@<major>` globally with pnpm, plus its install command | The next image rebuild resolves the newest version within the major | Needs a publish credential for CI and a registry read in each container; pnpm-only rules apply |
| **B. Dev Container Feature** (OCI artifact in the forge's registry) | One entry under `features` in `devcontainer.json` | Rebuilding takes the newest version matching the tag (`:1`) | The most "one step" in form; needs OCI publishing from CI, and each repository's lock file (`devcontainer-lock.json`) pins a digest that must be refreshed |
| **C. Claude Code plugin from a BELAY marketplace** (hooks, skill and command in one plugin) | `extraKnownMarketplaces` + `enabledPlugins` in `.claude/settings.json` (MCM already uses this for another plugin) | Claude Code updates the plugin from the marketplace | No CI publish; but the step lives in Claude Code settings, not the dev container (the spec's wording), the marketplace must be readable over the forge with credentials, and Node must still be on the path |
| **D. Git fetch of a BELAY tag at container start** | A `postCreateCommand` line | A moving tag (`cc-usage-v1`) fetched on each create | Simplest to build; weakest supply-chain story (no published artifact or checksum); needs forge read access at create time |

To record with the choice: the ADR, the CI job and credential (if A or B), and the guard test that pins the publish
step.

## R10. Nx and folder placement

**Decision**: The tracker becomes the Nx project `cc-usage` under `packages/cc-usage/`. `packages/` is an existing
top-level folder for shared packages, so no new top-level folder is added. It has `test` and `lint` targets wired the
way `pdlc` is, and its tests join CI's required targets.

**Rationale**: ADR-0001 (pnpm and Nx only), and the feature-validation checklist (CI runs every project's tests).

**Alternatives considered**: `scripts/` (where MCM keeps it) was rejected, because BELAY's `scripts/` is BELAY's own
tooling, not a shared package other repositories install.
