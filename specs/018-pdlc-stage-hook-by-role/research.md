# Research: The `pdlc` Desktop route recognises a stage hook by its role

## R1: Match by name shape, not by the `extension:` field

**Decision**: a route-point hook whose command matches `^speckit\.[a-z0-9][a-z0-9-]*\.spec-stage$` is handled by the
server. The rule is checked after the exact-name table `HANDLED` and before the enabled and optional fallback.

**Rationale**: Spec Kit names an extension's commands `speckit.<extension id>.<command>`. Extension ids are lowercase
kebab. The server's hook reader (`parseExtensionsYml`) keeps only `command`, `enabled` and `optional`, so the name is the
one field available. Its last segment states the role. The anchors and the dot-free middle segment reject
`speckit.spec-stage` (no extension), `speckit.mcm.spec-stage-extra` (another command) and `speckit.a.b.spec-stage`.

**Alternatives considered**:

- Add `speckit.mcm.spec-stage` to `HANDLED`. Rejected: it fixes MCM only, and every future adopter hits the same refusal.
- Require the `extension:` field to equal the middle segment. Rejected for now: it needs a parser change and adds no
  safety, because the role is read from the name either way.
- A configurable allowlist in the server's settings. Rejected: it needs operator setup for a fact that the name
  already carries.

## R2: Why taking over any stage hook is safe

**Decision**: the server's own stage change in `start_spec` (`moveStage` to `spec-in-progress`, with its trailer) is
treated as the full equivalent of a target repository's after-specify stage hook.

**Rationale**: that is the role the 016 hand-off (item 4) defines for the hook. MCM's hook does exactly that. A target
whose hook does more than record the stage is, by the runbook's new rule, expected to name the extra work differently,
and a differently named mandatory hook blocks the route. That is the safe outcome.

## R3: Where the rule is written down

**Decision**: amend 016 research R3's table row (marked "amended by feature 018"), add one clause to the 016 contract's
`check_spec_kit` row, and rewrite the runbook's hand-off item 4, the BELAY-file table row and the
`spec_hook_unsupported` row. ADR-0006 is not touched: it records BELAY's own hooks, which do not change. Records are
superseded, never rewritten, and nothing here supersedes a decision.

## R4: Version

**Decision**: server 0.2.6 → 0.2.7. The hand-off's "0.2.4 or later" becomes "0.2.7 or later", because an adopter with
its own stage hook needs this fix.
