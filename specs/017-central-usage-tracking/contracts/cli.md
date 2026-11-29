# Contract: the `cc-usage` command

MCM 105's `contracts/cli.md` is the base contract. Every command, flag, exit code and output shape in it carries over
unchanged, except for the changes below.

## Changes

| Change | Detail |
| --- | --- |
| How it is invoked | `cc-usage <command>` (an installed command), not `node scripts/cc-usage.mjs <command>`. |
| `--repo <name[,name…]\|all>` | **New.** Accepted by `sessions`, `trend`, `compare`, `feature`, `features`, `findings`. Default: the current checkout's repository (research R3, R4). An unknown repository name gives zero rows, not an error. |
| `repository` column | Present in table output whenever more than one repository is in scope, and always in `--json` rows. |
| `doctor` | Adds the line `repository: <name>`, or `repository: unknown (no origin remote)`. |
| Configuration | Reads `CC_USAGE_INGEST_URL`, `CC_USAGE_TOKEN_URL`, `CC_USAGE_CLIENT_SECRET` and `CC_USAGE_FORGE_TOKEN`, falling back to the `MCM_*` names (research R5). `doctor` names which one was used, never its value. |
| `install` | **New.** Registers the hooks and the `usage` skill in `$CLAUDE_CONFIG_DIR` (research R8). Idempotent; merges with existing settings; exit 0 when done or already done, exit 1 when the settings file cannot be parsed (and it is left untouched). |

## Unchanged, and pinned by the moved tests

- `hook` always exits 0 and prints nothing.
- The 15-minute ship interval, the shipment at session end, the 24-hour stale rule, the 50 MB spool cap, and the
  5-minute back-off after a failed ship.
- `now` works offline.
- Output is capped at 10 rows without `--json`.
