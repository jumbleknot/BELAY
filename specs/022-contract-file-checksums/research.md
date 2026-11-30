# Research: feature 022

## R1. The list's form

- **Decision**: JSON `{ files: [{ path, sha256 }] }`, sha256 of the UTF-8 text with CRLF → LF, sorted by path.
- **Rationale**: the form check already normalises CRLF (`setup-check.mjs` `lf`); a Windows checkout of an adopter
  must not read as out of step. JSON is what `contract/proposal-labels.json` already uses.
- **Alternatives**: comparing whole files (the server would ship nine copies); git blob ids (CRLF-sensitive).

## R2. Making the guard un-cacheable-around

- **Decision**: declare `inputs` on `pdlc:test`: `default`, `^default`, `{workspaceRoot}/scripts/lib/**/*`,
  `{workspaceRoot}/scripts/__tests__/fixtures/stage-trailer/**/*`.
- **Rationale**: `nx.json`'s default inputs are `{projectRoot}/**/*`, so a change to `scripts/lib/` would replay a
  cached pass. This also closes the same latent gap for `tests/unit/stages.test.mjs`, which already reads those
  fixtures.
- **Alternatives**: `cache: false` (slower for every unrelated change); placing the guard in `scripts:test` (then the
  list under `mcp-servers/` would need the same cross-project input).

## R3. Report shape

- **Decision**: `contract_files` with four arrays, plus one warning when any list is non-empty except `in_step`.
  `unchecked` holds files whose read was refused (`forge.raw` threw), never counted as in step.
