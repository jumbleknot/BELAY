---
type: Convention
title: Secrets management posture
description: No clear-text secrets in git, what secrets/ may hold, the forge credentials and the dependency bot's tokens with their deliberately separate scopes, why ANTHROPIC_API_KEY is never set where AI coding runs, and the scan, redactor and never-print rules that keep a credential out of output, digests and wiki pages.
tags: [secrets, security, credentials, forge]
timestamp: 2026-12-14
---

# Secrets management posture

**No clear-text secret is ever committed.** `.gitignore` ignores `.env` and `.env.*` (keeping
`.env.example`) and key material (`*.pem`, `*.key`, `*.pfx`, `*.p12`). `secrets/` is tracked only for
`.gitkeep`, `README.md` and `*.example` templates. A secret a tool needs lives in an environment
variable or a gitignored file, and its template is an `*.example` file.

## The credentials

| Name | Where it lives | Scope | Used by |
| --- | --- | --- | --- |
| `FORGE_TOKEN` | user environment variable | read-only (`read:repository`, `read:issue`, `read:package`) | `ci-status.mjs`; read fallback for `backlog.mjs` |
| `FORGE_ISSUE_TOKEN` | user environment variable | `write:issue` + `read:repository` | `backlog.mjs` and `taskstoissues.mjs` writes; `pdlc:integration-forge`, which maps it to `PDLC_FORGE_TOKEN` for its own child process only, at the point of use. It covers the proposal tools; since feature 016 the `pdlc` token also needs `write:repository`, so the spec lifecycle against the real forge needs an operator-made test token with both |
| the `pdlc` token | **the workstation only**, in two copies, both protected by Windows DPAPI for the logged-in user, so any process running as that user can read them: a `sensitive` setting of the `pdlc` Claude Desktop Extension (measured: encrypted at rest in the extension's settings file under `%LOCALAPPDATA%\Claude-Data`, with Electron `safeStorage`), and from server 0.2.13 the server's own saved copy (`pdlc\settings.json` in Claude's package folder, the token only as a DPAPI blob; constitution 1.2.0, [ADR-0008](../decisions/adr-0008-pdlc-saved-settings.md)). The saved copy **outlives uninstalling the extension**; removing it, and revoking the token as the real kill switch, are in [the pdlc runbook](../runbooks/pdlc.md). Never in the dev container, CI or the tree | `write:issue` + `write:repository` (feature 016: it publishes a spec's feature branch; a protected default branch refuses its pushes at the forge, measured. Before 016, `read:repository`) | the `pdlc` server only. Dedicated: revoked and re-minted on its own, which breaks nothing else. Reaches git only through `GIT_CONFIG_*` in each child's environment, never argv or `.git/config` |
| the git credential for `origin` | the git credential helper | the account's push access | `forge-pr.mjs` (open, merge, dispatch), through `git credential fill` |
| `CI_DIGEST_TOKEN` | repository Actions secret | `write:issue`, `write:package`, `read:repository` | the CI failure-digest step, the weekly dependency-bot health report, the `security-heal` per-advisory backlog items, and (read-only) the branch-protection read for that report, the branch reaper and the dependency auto-merge controller, because only a repository admin may read `/branch_protections`: the run token and the restricted merging account both get 403 (measured 2026-11-24 and 2026-12-16). Also the coded fallback for `feature-merged` (feature 016) on a 401/403, which is not expected to be used: the run token was measured able to comment on and close an issue on a `push` |
| `RENOVATE_TOKEN` | repository Actions secret, never the dev container | `read:user`, `read:organization`, `write:repository`, `write:issue`, on the dedicated restricted `belay-renovate` account | the dependency bot's `renovate` workflow, and the `security-heal` workflow's heal step, mapped there to `SECURITY_HEAL_TOKEN` to push `security-heal/sca` and open its PR; the auto-merge controller merges it ([ADR-0009](../decisions/adr-0009-dependency-updates-merge-under-a-written-policy.md)). Reused deliberately rather than adding a second bot credential with the same scopes; rotating it affects both workflows ([runbook](../../docs/runbooks/renovate.md#the-token)) |
| `DEP_AUTOMERGE_TOKEN` | repository Actions secret, never the dev container | `write:repository`, `write:issue`, on the dedicated restricted `belay-automerge` account: a Write collaborator on this repository only, on no push allowlist | the `dependency-automerge` controller step only (feature 026): merging, the ledger issue, the `automerge/*` labels, the dashboard tick. No workflow that runs on pull requests may reference it. Separate from `RENOVATE_TOKEN` on purpose: the account that proposes never merges (FR-013). Rotated every **90 days** ([runbook](../../docs/runbooks/renovate.md#the-token)) |
| `RENOVATE_GITHUB_COM_TOKEN` | repository Actions secret (optional) | a github.com fine-grained token: public-repository read, no permissions | release lookups in the `renovate` run, past github.com's anonymous rate limit |

Full detail is in the [CI runbook](../../docs/runbooks/ci.md#secrets) and the
[backlog runbook](../../docs/runbooks/backlog.md#the-credential).

## Rotation

The constitution requires every secret to be rotated on a defined schedule, and at once on suspected compromise. Today
only `DEP_AUTOMERGE_TOKEN` has a stated schedule: every 90 days, with the steps in
[the dependency-bot runbook](../../docs/runbooks/renovate.md#the-token), ending with a controller dry run (feature 026,
research R4). Every other token is rotated on suspected compromise only, and nothing checks any schedule; the gap is
registered in [rules stated but not enforced](unenforced-rules.md).

## Gotchas

- **Never set `ANTHROPIC_API_KEY` on a machine or container where AI coding runs.** AI coding runs on
  the subscription. Claude Code silently prefers that variable over a subscription login and bills
  per token. MovieCollectionManager measured about $15 in one unnoticed day. A tool that needs a
  model key gets it under a different name, mapped to `ANTHROPIC_API_KEY` only in the process that
  uses it.
- **The tokens stay separate on purpose.** `FORGE_TOKEN`'s read-only scope is what `ci-status.mjs`
  relies on. Widening it would quietly give the CI-status path write access and tie two tools to one
  revocation. Forgejo tokens are account-wide, so scope is the server-side limit, and
  `backlog.mjs`'s same-repository write guard is the client-side one.
- **A credential is never printed.** No tool echoes a token, and `forge-pr.mjs` never logs what
  `git credential fill` returns. Never type a `git credential fill` recipe by hand into a command
  whose output is captured.
- **Everything CI publishes goes through the fail-closed redactor** (`scripts/ci-digest-redact.mjs`).
  It rewrites credentials and the forge host, and withholds an excerpt entirely if anything
  credential-shaped survives. "Excerpt withheld" in a digest means exactly that.
- **`scripts/secret-scan.mjs` scans every tracked file in `scripts:lint`, after its selftest.** A
  finding names the file, line and rule, never the value. Keep test fixtures
  that look like credentials obviously fake, so they never train anyone to ignore a real hit.
- **Wiki pages and docs never name the forge host, a tailnet address or a host-and-port pair** (see
  [the brief](../INSTRUCTIONS.md), §3). Refer to them abstractly. `scripts/check-topology-scrub.mjs`
  fails any real `*.ts.net` host in a tracked file; a host containing `tailnet` or `example` is a
  placeholder, and `<tailnet-host>` is the one to use in prose.
- **A running process keeps its old environment.** A token set after the editor or terminal started
  is invisible to it, and a tool reports the variable as missing. Restart the process before
  concluding the token is wrong.

See [the .env inline-comment trap](../gotchas/env-file-inline-comments.md) for a way a correct secret
gets corrupted on its way in.
