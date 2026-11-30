# Research: A clean spec from the first look

## R1: How the pane knows a spec is still the scaffold

**Decision**: `start_spec` stores `scaffold_sha256`, the SHA-256 of the `spec.md` content it writes, in the spec's state
file (`worktree.update`). The pane compares each read of `spec.md` against it.

**Rationale**: the server keeps no state in memory, because the pane and the model are served by two processes
(measured in 016). The state file is already the per-spec record on disk. A content hash needs no write hook, so it
stays right whoever changes the file: `write_spec_file`, a pane save, `take_latest_spec` or a hand edit in the worktree.
It is also true by construction: the notice shows exactly while the file says nothing the template did not.

**Alternatives considered**:

- A `drafted: true` flag set by `write_spec_file`. Rejected: it misses every other way the file changes, and it needs a
  write on each path.
- Detecting template placeholders (`[FEATURE NAME]`) in the content. Rejected: it is template-specific, and a target
  repository's template may differ.
- Only changing the skill to open the pane later. Rejected as the sole fix: the spec tab also appears beside the
  proposal (`has_spec`), so the scaffold would still be one click away.

## R2: The Desktop Input line, and how the session still gets the proposal

**Decision**: `fillTemplate` puts `Proposal #<n>: <title>` alone into `$ARGUMENTS`. `start_spec` returns
`proposal: { title, body }`. The skill writes from it, or from `get_proposal` on resume.

**Rationale**: the template's line is `**Input**: User description: "$ARGUMENTS"`, so a single line keeps it one line.
The body still reaches the writing session, and it stays on the forge as the source of truth.

## R3: The VS Code Input line

**Decision**: a registered local edit to `.claude/skills/speckit-specify/SKILL.md`: when the description's first line
is `Proposal #<n>: <title>`, the Input line carries that line only, and the rest is the feature description. Registered
in `LOCAL_EDITS` with a marker, and as a row in `docs/runbooks/spec-kit.md`.

**Rationale**: the Input line is written by the session following that skill, so the skill is where the rule belongs.
The spec-kit runbook allows a registered local edit when nothing Spec Kit reads can carry the change.

**Alternatives considered**:

- A `spec-template` override with a different Input placeholder. Rejected: it forks the whole template, which must then
  track upstream, and `start_spec` fills `$ARGUMENTS` for every target repository's template.
- Trimming the line in the `after_specify` stage hook. Rejected: the hook records a stage on the forge; rewriting a spec
  file there mixes two jobs, and the wrong text would exist until the hook ran.
- Changing the pick-up convention to pass only the first line. Rejected: the specify step would lose the body as its
  feature description.

## R4: Version

**Decision**: 0.2.7 → 0.2.8. The skill zip changes too, so the operator re-uploads both.
