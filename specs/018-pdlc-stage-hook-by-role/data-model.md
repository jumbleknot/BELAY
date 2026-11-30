# Data Model: The `pdlc` Desktop route recognises a stage hook by its role

## Route-point hook (unchanged shape)

`check_spec_kit.hooks[]`: `{ point, command, optional, handling }`, where `point` is one of `before_specify`,
`after_specify`, `before_clarify` or `after_clarify`.

### Handling, in order of precedence

1. `command` is in the exact-name table: the table's handling (`speckit.git.feature` and `speckit.belay.spec-stage` →
   `server`; `speckit.git.commit` and `speckit.agent-context.update` → `not_run`).
2. **New**: `command` matches `^speckit\.[a-z0-9][a-z0-9-]*\.spec-stage$` → `server`.
3. The hook is disabled, or optional → `not_run`.
4. Otherwise → `unsupported`. Any `unsupported` hook makes `ok` false, and `start_spec` refuses with
   `spec_hook_unsupported`, naming each such hook as `<command> (<point>)`.

No state transitions change.
