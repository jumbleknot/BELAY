---
type: Convention
title: Nx as the universal task runner
description: Why every test, lint, build, e2e and deploy operation goes through an Nx target rather than the underlying tool, the scripts and pdlc targets that are CI's whole check surface, and the deliberate exception for operator CLIs whose arguments vary per invocation.
tags: [nx, monorepo, tooling, build]
timestamp: 2026-11-22
---

# Nx as the universal task runner

The constitution's **Monorepo Build Tool** principle requires every test, lint, build, e2e and deploy
operation to run through an Nx target, as `pnpm nx run <project>:<target>`. pnpm scripts in
`package.json` may exist only as implementation details called by a target, never as the main way to
run something.

Today the workspace has two projects. `scripts` (`scripts/project.json`) has three targets:

| Target | What it runs |
| --- | --- |
| `pnpm nx run scripts:lint` | every gate and its selftest: the Spec Kit override gate, the CI digest-coverage gate, the secret-scan, redactor, digest, `ci-status`, `sast-scan`, `check-coverage`, `image-scan` and `check-image-findings` selftests, the egress allowlist check, and the tree scans (secret scan, topology scrub, toolchain consistency, inline and argv secrets, override floors, resource naming, OpenWiki OKF and governance) |
| `pnpm nx run scripts:test` | `node scripts/check-coverage.mjs --run`: every `scripts/__tests__/*.test.mjs` under Node's built-in coverage, then the 70% line-coverage gate, with its verdict as the last line |
| `pnpm nx run scripts:build-devcontainer-image` | a local build of the dev-container toolchain image. It needs an engine with **open egress** (CI, or a host engine such as Docker Desktop), never the sandbox; the normal path is the `devcontainer-image` workflow |

`pdlc` (`mcp-servers/pdlc/project.json`, the operator-tool MCP server of feature 014,
[ADR-0005](../decisions/adr-0005-operator-tool-mcp-servers.md)) has five:

| Target | What it runs |
| --- | --- |
| `pnpm nx run pdlc:lint` | `node --check` over its modules, then `mcpb validate` over its manifest |
| `pnpm nx run pdlc:test` | its unit and contract tests under coverage, then `check-coverage.mjs --policy mcp-servers/pdlc/coverage-policy.yaml` |
| `pnpm nx run pdlc:integration` | real git against local bare repositories |
| `pnpm nx run pdlc:integration-forge` | the real forge and `ci-smoke`; operator-run, never in CI, fails without `FORGE_ISSUE_TOKEN` |
| `pnpm nx run pdlc:pack` | the Claude Desktop Extension and the skill zip, under `target/pdlc/` |

`saved-searches` (`packages/saved-searches/project.json`, the saved-search domain package of feature 017) has two:

| Target | What it runs |
| --- | --- |
| `pnpm nx run saved-searches:lint` | `node --check` over its source |
| `pnpm nx run saved-searches:test` | its unit tests |

**`scripts:lint`, `scripts:test`, `pdlc:lint`, `pdlc:test`, `pdlc:integration`, `saved-searches:lint` and
`saved-searches:test` are exactly what CI runs**
(see [CI guardrails](../runbooks/ci.md)), so running them locally reproduces the required check.

## Gotchas

- **Operator CLIs are run directly with `node`, and that is not drift.** `scripts/ci-status.mjs`,
  `scripts/forge-pr.mjs`, `scripts/backlog.mjs` and `scripts/taskstoissues.mjs` take different
  arguments on every call and are typed by a human or an agent several times in one turn. They are
  not test, lint or build operations, so they get no target. Their unit tests still run inside Nx,
  through `scripts:test`, so nothing escapes the gate. The dividing line is *who types the command*:
  fixed-argument gate, build, test and lifecycle operations get targets, and tools whose flags vary
  per call do not. MovieCollectionManager also had a cost reason: a target took about 60 seconds of
  project-graph computation there, against 0.09 seconds for the same script run directly. BELAY's
  graph is small, about 1 second per target, so the reason here is the varying arguments.
- **BELAY runs its gates through Nx in CI too.** MovieCollectionManager's constitution v2.12.0 lets
  CI run `scripts/` gates directly with `node`, to avoid that 60-second cost. BELAY did not adopt the
  exception, because at about 1 second per target nothing needs it.
- **A gate may also be run on its own for speed while iterating**, for example
  `node scripts/check-speckit-overrides.mjs`. That is fine for a quick check. The target is still the
  definition of "passes", so run it before you push.
- **A new project gets targets, not package.json scripts.** When a project appears under
  `backend/`, `frontend/`, `agents/`, `mcp-servers/`, `packages/` or `tools/`, its operations are Nx
  targets from the start. The constitution names the Nx plugins each stack uses. Adding one is a
  structural decision, so ask first.
- **Lockstep groups are exact.** `nx`, any `@nx/*` and `@playwright/test`, when added, are pinned to
  an exact version, because their packages must move together. Other dev dependencies may use `^`, since the lock file pins
  every install (constitution, **Dependency Security**).
- **`test` is cached in `nx.json`.** Its inputs are the project's own files. A test that depends on
  state Nx cannot see, such as a live forge or a running database, must not be cached. Mark such a
  target `cache: false` when one is added, or a stale pass is replayed from cache.

- **No Nx plugin for coding assistants is installed, by decision.** `nx configure-ai-agents` would
  enable the `nx@nx-claude-plugins` Claude Code plugin in `.claude/settings.json` and write an Nx
  block into `CLAUDE.md`. BELAY tried it on 2026-11-22 and removed it, as MovieCollectionManager did,
  because it went unused there for a long time. It also pulled an unpinned third-party marketplace
  into every session. Don't re-run the generator without asking. `configure-ai-agents --check`
  reporting agents as "not configured" is expected. Use the plain commands the plugin's skills
  wrapped: `pnpm nx show projects` and `pnpm nx show project <name>` to explore the workspace,
  `pnpm nx graph` for dependencies, and `pnpm nx g <generator> --dry-run` before any scaffolding. A
  new generator from a new plugin is still a structural decision, so ask first.

See [package-manager enforcement](./package-manager-enforcement.md) for how dependencies get
installed in the first place.
