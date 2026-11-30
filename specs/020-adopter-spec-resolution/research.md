# Research: Proposal intake that finds the right spec in every adopting repository

## R1. Branch → spec folder

- **Decision**: exact folder name equal to the branch's last `/` segment wins. Otherwise take the segment's feature key
  (`^\d{8}-\d{6}` timestamp, else `^\d{3,}`, each followed by `-`) and match folders named `<key>-…`. One match → it;
  none → none; several → ambiguous (refused, never guessed).
- **Rationale**: matches MCM's measured multi-branch practice (`108-proposal-intake`, `108-proposal-intake-outcomes`)
  and Spec Kit's own numbering (`extract_feature_num_from_branch` keeps the last segment and checks the timestamp form
  first). The exact match keeps every existing single-branch feature on today's path.
- **Alternatives**: number only (an exact name is the stronger evidence, so it should win); keep the last segment
  (the defect).

## R2. Title marker

- **Decision**: the title, trimmed, ends with `[Partial Feature]` or `[Full Feature]`, compared ignoring case. The title
  comes from the forge's pull request for the commit; when that is unavailable, from the merge subject
  `Merge pull request '<title>' (#n) from <branch> into <base>` (Forgejo's default, already parsed for the number and
  branch). No marker means full, and the closing comment says so. The partial comment carries
  `<!-- pdlc-partial: sha=<merge sha> -->`; a re-run that finds it posts nothing.
- **Rationale**: MCM's convention, adopted so the two repositories behave the same (maintainer's decision,
  2026-11-30). Treating "no marker" as full keeps every existing habit working.
- **Alternatives**: all of `tasks.md` ticked (a deliberately open task would block the close forever); a flag on
  `forge-pr.mjs open` (not needed; can be added later without changing this contract).

## R3. Planning hook order

- **Decision**: `SPECIFY_FEATURE_DIRECTORY` → branch (R1, folders that contain `spec.md`) → `feature.json` → refuse.
  A branch hit rewrites `feature.json` when it is absent or names another folder; an ambiguous branch falls back to
  `feature.json` only when it names one of the candidates.
- **Rationale**: the branch is the evidence that cannot be stale; `feature.json` is a local cache. Spec Kit's
  `setup-plan` still reads `feature.json`, so rewriting it is what makes the plan step follow the branch. MCM measured
  the stale case (107 on the 108 branch).
- **Alternatives**: keep `feature.json` first and only warn (still plans the wrong spec).

## R4. `check_setup` warnings

- **Decision**: report-only `warnings: [{ code, message }]`:
  - `feature_json_tracked`: `GET …/raw/.specify/feature.json?ref=<default>` returns a file.
  - `numbered_branches_unscoped`: `.specify/extensions/git/git-config.yml` on the default branch has no non-empty
    `branch_template` or `branch_prefix`, and some branch name contains `/` with a last segment matching R1's key.
    The message names up to five and the count.
  - `branches_unchecked`: the branch list could not be read (refusal or error); the rule is not silently skipped.
  The branch list uses the client's existing pager, capped at 10 pages; a truncated list still yields warnings for what
  was read, and says it was partial.
- **Rationale**: the server must not import `scripts/` (independence guard), and the check is about branch *names*, so
  a three-line local test suffices. `ok` keeps its meaning ("can take proposals").
- **Alternatives**: fail `ok` (these repositories *can* take proposals); patch Spec Kit's script (Spec Kit-owned, and
  the fix belongs upstream; MCM patched its own copy).
