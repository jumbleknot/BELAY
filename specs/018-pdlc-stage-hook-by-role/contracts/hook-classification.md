# Contract delta: hook classification in `check_spec_kit` and `start_spec`

This amends [016 contracts/tools.md](../../016-pdlc-spec-intake/contracts/tools.md) (`check_spec_kit`) and
[016 research R3](../../016-pdlc-spec-intake/research.md). The result shape is unchanged.

| Hook at a route point | `handling` | Blocks the route |
| --- | --- | --- |
| `speckit.<extension>.spec-stage`, where `<extension>` is a lowercase Spec Kit extension id (`[a-z0-9][a-z0-9-]*`) | `server` | No |
| `speckit.git.feature` | `server` | No |
| `speckit.git.commit`, `speckit.agent-context.update` | `not_run` | No |
| Any other hook that is disabled or optional | `not_run` | No |
| Any other enabled, mandatory hook, including `speckit.spec-stage` and `speckit.<ext>.spec-stage-<anything>` | `unsupported` | Yes: `ok: false`; `start_spec` refuses `spec_hook_unsupported` |

Examples, as tested:

| Command | `handling` |
| --- | --- |
| `speckit.belay.spec-stage` | `server` |
| `speckit.mcm.spec-stage` | `server` |
| `speckit.mcm.something-else` (mandatory) | `unsupported` |
| `speckit.spec-stage` (mandatory) | `unsupported` |
| `speckit.mcm.spec-stage-extra` (mandatory) | `unsupported` |
