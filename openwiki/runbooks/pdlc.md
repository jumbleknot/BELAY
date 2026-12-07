---
type: Runbook
title: The pdlc server — proposal intake from Claude Desktop
description: How the pdlc operator-tool MCP server lets a Claude Desktop session on the workstation file and refine feature proposals as forge issues, write each one's spec with the repository's own Spec Kit and publish it on a feature branch, and show a proposal or spec in the right-hand pane — the default branch read-only, building and installing the .mcpb with its four settings, the dedicated pdlc token and its two scopes (write:repository since feature 016), the measured host facts, the skill update rule, the audit trail in the host's stderr log joined to the forge timeline by correlation_id, the refusal codes, and the hand-off that makes another repository (MCM) accept proposals and specs.
tags: [pdlc, mcp, claude-desktop, proposals, runbook]
resource: docs/runbooks/pdlc.md
resource-sha256: fecec27695e4a906adf3c0090e7d2ca6794a250966afca3b96b4647d8d8c9597
timestamp: 2026-12-07T02:32:29.074Z
---

# The pdlc server — proposal intake from Claude Desktop

`pdlc` ([ADR-0005](../decisions/adr-0005-operator-tool-mcp-servers.md)) is a local stdio MCP server that Claude
Desktop launches on the workstation. Its tools list the owner's repositories, keep a local copy of each whose
default branch is read-only, check that a repository is set up for proposals and for Spec Kit, and read, create,
update and comment on proposals (issues labelled `type/proposal`). Since feature 016
([ADR-0006](../decisions/adr-0006-pdlc-spec-intake.md)) they also write a proposal's spec in a worktree of its own
with the repository's own Spec Kit scripts, commit it under the author's git identity on approval, publish **only its
feature branch**, move the proposal through its stages, and show a proposal or a spec in the right-hand pane. It is built with `pnpm nx run pdlc:pack` into a `.mcpb` extension and a skill zip; every version merged to `main` is
published as a release `pdlc-v<version>` carrying both, which is where the operator downloads them (item #105); only
the newest three releases are kept (item #126).
Full detail is in [docs/runbooks/pdlc.md](../../docs/runbooks/pdlc.md).

## Gotchas

- **It never closes a proposal.** It moves it to `spec-in-progress` and `ready-to-plan` (or back, or withdrawn);
  Claude Code's `after_plan` hook moves it to `in-engineering`; only the merge closes it, in CI (`feature-merged`).
  There is no close, delete, free-relabel or bulk tool.
- **Nothing BELAY runs depends on it.** The web form, `ready`, pick-up, the stage hooks and close on merge work with
  the server uninstalled, and a guard test fails on any reference to it from BELAY's tooling.
- **It never pushes to a default branch.** Every git call is matched against exact allowed shapes, a push goes only to
  the spec's own feature branch, and a protected default branch is the forge's second refusal (measured). Branch
  numbers come from the repository's own script, run as a dry run in a credential-free scratch clone; a branch not
  yet published is invisible to the numbering.
- **A dedicated token**, named `pdlc`, with `write:issue` + `write:repository` only (`read:repository` before 016;
  scopes cannot be widened, so upgrading means a new token), used by nothing else, held in the extension's
  sensitive setting and, from 0.2.13, the server's saved copy (both encrypted at rest under Windows DPAPI for the
  user). It never reaches argv, results, logs or `.git/config`: git authenticates
  through `GIT_CONFIG_*` in each child's environment.
- **The default-branch copies are fast-forward only.** A dirty, off-branch, diverged or foreign copy is refused and
  left byte-identical; the operator fixes it in their own tools. Specs live in worktrees under `.pdlc-specs\`, drafts
  under `.pdlc-drafts\`, both in the clone folder.
- **The pane's calls and the model's calls are served by two server processes** (measured), so the server keeps no
  state in memory: revisions are hashes of files on disk. The page asks for the `fullscreen` display mode, shown as
  the right-hand pane, and polls while on screen (2 s, backing off to 8 s, so a chat edit shows within 8 s); a save against an old revision is refused `pane_edit_pending`, and
  the author's text is kept, so no edit is lost. A saved proposal and its spec share one page as tabs (the proposal,
  then each spec file), and an **Open beside the chat** button asks again when the page is shown inline. A spec file
  opens as an editable Preview (with a switch to the Markdown source); only the blocks the author edited are rewritten.
  Until the session's first write, a just-started `spec.md` shows "being drafted in the chat" instead of the unfilled
  template, and the spec's Input line names the proposal only (0.2.8, feature 019).
  Claude Desktop keeps a page it has read under its address, so the address carries the server version and a
  reinstall is read afresh; the pane's footer shows the running version.
- **The audit log is the host's capture of stderr**, one `audit` line per call, allowed or refused, joined to the
  forge's issue timeline by `correlation_id`. Measured: it lands in Claude Desktop's general
  `%LOCALAPPDATA%\Claude\logs\main.log`, which rolls at about 10 MiB through five files, so retention is by
  volume (about five weeks when measured) and lines are picked out by `"service":"pdlc"`. The per-server log is
  named from the manifest's `display_name`, which must therefore be a valid Windows file name. It says "connected" even when
  the server refused to start, so a startup failure is read from `main.log`.
- **The workstation needs Git for Windows, a git identity and the built-in Windows PowerShell 5.1.** Measured on
  the Microsoft Store build: the server runs on Claude Desktop's own Node (v24), finds `git` on the user's inherited
  `PATH`, and runs Spec Kit's `ps` scripts with `powershell.exe` when `pwsh` is absent (same output, measured). Its data folder is under
  `%LOCALAPPDATA%\Claude-Data`, not `%APPDATA%\Claude`.
- **Run sessions in a plain chat, never in a Project coordinator (Beta) project.** Measured 2026-11-26: that
  project type's threads do not get the installed extension, so the skill finds no tools and stops. Nothing is
  connected in advance; the plain chat asks for access to the clone folder when the skill first reads it, and the
  operator approves.
- **The live-forge tier needs a 016-scoped token.** `pdlc:integration-forge` publishes a spec branch on `ci-smoke`, so
  it takes an operator-made `write:issue` + `write:repository` token as `PDLC_IT_TOKEN`; the dev container's
  `FORGE_ISSUE_TOKEN` cannot push. Its published branches stay until the operator agrees to delete them.
- **Rebuild and re-upload after every merge** that changes the server or the master skill. Nothing updates itself.
  A rebuild meant for installing bumps the server's patch version, which also names the skill zip.
- **Upgrade by opening the new `.mcpb` over the old one.** Measured 2026-12-06: Claude Desktop offers **Update** and
  keeps all four settings. From 0.2.13 the server also saves its own copy (constitution 1.2.0, ADR-0008), so after an
  uninstall the settings can be left empty; a value typed in always wins, and `started` logs each one's source.
- **The saved copy outlives an uninstall, and is not where it looks.** The Store build redirects it to
  `%LOCALAPPDATA%\Packages\Claude_<publisher id>\LocalCache\Local\pdlc\settings.json`; the runbook's
  removal step deletes both locations. Revoking the token on the forge is the real kill switch.
- **A server that did not start looks like another connector answering** in the chat (measured: "no GitHub account
  is linked"). Look for its `ERROR` line in `main.log`.
- **A target's stage hook is recognised by its name.** The Claude Desktop route takes over a mandatory stage hook only
  when it is named `speckit.<extension id>.spec-stage` (BELAY's `speckit.belay.spec-stage`, MCM's
  `speckit.mcm.spec-stage`; server 0.2.7 or later, feature 018), because `start_spec` makes the same stage change
  itself. Any other mandatory specify or clarify hook makes `start_spec` refuse `spec_hook_unsupported`.
- **A contract change is breaking.** A tool, parameter, enum, heading or section-id change moves the skill, the
  manifest and every target's form copy in the same PR; `check_setup` reports a target's copy as `out_of_step`.
- **`check_setup` compares label names only, and warns without failing** (feature 020, server 0.2.9). Colours and
  descriptions are the target's own and `status/bot-managed` is never required. Its `warnings` name a committed
  `.specify/feature.json` and branch names Spec Kit would misnumber (`chore/1129-…` with no branch scope). The
  hand-off guide lists the traps MCM hit adopting the intake (#116). An adopter imports the stage change and the
  test-count comment (`scripts/lib/proposal-stage.mjs`, `proposal-test-count.mjs`, feature 021) instead of porting
  them, passing its own forge access. Porting the tooling or the workflow to another ecosystem is not this
  hand-off: `docs/porting/pdlc-core-tools.md` and `docs/porting/pdlc-repository-adoption.md` cover it.
- **`check_setup` also verifies the copied contract libraries and fixtures** (feature 022, server 0.2.10) against
  `mcp-servers/pdlc/contract/library-files.json` (sha256, line endings normalised): `contract_files` lists each as in
  step, missing, out of step or unchecked, with a warning that never changes `ok`. In BELAY, changing a listed file
  fails `pdlc:test` until `node mcp-servers/pdlc/scripts/contract-manifest.mjs --write` regenerates the list.
- **Adopter follow-ups** (feature 023, server 0.2.11, MCM's #124): a merge with no title marker leaves the proposal
  open in both repositories, and the pull-request tool refuses one on a proposal's branch; no `pdlc` tool reads the
  partly-merged tag. `pdlc_numbering_patched: true` in `.specify/extensions/git/git-config.yml` declares a patched
  branch script and silences the numbering warning. `proposal-stage.mjs` finishes an interrupted stage move
  (`resumed`) and `proposal-test-count.mjs` takes an optional `detail`.
