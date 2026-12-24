# Contract: the `renovate.json` policy rules

`check-renovate-config.mjs` enforces these rules offline. The guard tests in `scripts:test` run them against the real
`renovate.json` and the real workflow, and the `--selftest` in `scripts:lint` proves each rule can fail. Each rule names
the requirement it holds up. A failure prints the rule ID, the file and the offending key or pin.

| ID | Rule | Holds up |
| --- | --- | --- |
| **C1** | *(Amended 2026-12, feature 026, [ADR-0009](../../../docs/decisions/ADR-0009-dependency-updates-merge-under-a-written-policy.md); earlier amended 2026-12-06 by ADR-0007.)* No `automerge` other than `false` anywhere, `lockFileMaintenance` included: the dependency auto-merge controller is the only automatic merger, under `.forgejo/dependency-automerge-policy.json`, and the failure names that file. No `platformAutomerge: false`, no `automergeType` but `pr`. `rebaseWhen` is `behind-base-branch`, unconditionally. Originally: no automerge anywhere; ADR-0007 allowed it on lock-file maintenance and bare `patch` rules. | FR-002 (amended), SC-003; 026 FR-005 |
| **C2** | `timezone` is `UTC`. Every `schedule` in the config (top level, `lockFileMaintenance`, every `packageRules[].schedule`) is a list of five-field cron expressions, and each intersects at least one of `renovate.yml`'s `on.schedule` crons. The window cron falls inside the top-level window, and **no** security cron falls inside it. `lockFileMaintenance.schedule` is present. A preset default is never assumed. | FR-004, FR-005, FR-013 |
| **C3** | `vulnerabilityAlerts.schedule` is `[]`, its `minimumReleaseAge` is shorter than the `*` rule's, and `osvVulnerabilityAlerts` is `true`. The worst-case delay (security age + the largest gap between security crons) is ≤ 24 hours. | FR-003, FR-006, SC-001 |
| **C4** | *(Amended 2026-12, feature 026.)* `prHourlyLimit` equals the policy's `routineCap`, and `prConcurrentLimit` > `prHourlyLimit`. `prPriority` follows the policy's `order` (never rising along it), and the `lockFileMaintenance` priority (set in `packageRules`) is the lowest, below Renovate's default 0. Every rule that sets `groupName` also sets `prPriority`. Every group rule comes before every hold and approval rule. *(Amended 2026-12-24, feature 026 FR-056.)* Every routine schedule, the top level and `lockFileMaintenance`, spans one clock hour. Originally: limit ≥ 1, order lock files > docker base images > docker digest pins > 0. | FR-004, SC-004; 026 FR-015–FR-017 |
| **C5** | `lockFileMaintenance.enabled` is `true`. Every **package-manager** lock file that `lockFileMaintenance` refreshes has its toolchain installed by `renovate.yml`. Today that is `pnpm-lock.yaml` with `install-pnpm.sh`. `.devcontainer/devcontainer-lock.json` is not one: no manager refreshes it, and it is excluded (data-model.md inventory). | FR-005 |
| **C6** | Every detected pin is managed or excluded (data-model, Managed pin). Every custom manager uses `managerFilePatterns`, never `fileMatch`, and captures at least one pin. Every exclusion matches at least one pin. | FR-008, SC-002 |
| **C7** | *(Amended 2026-12, feature 026.)* Every hold carries `Why:`, `item #N` and `Re-check:`. Every approval rule carries `Why:` and `Re-check:`. One rule sets `dependencyDashboardApproval: true` for `matchUpdateTypes: ["major"]`, and no rule sets it on a `patch` or `minor` track except the `spec kit` group or a rule naming only the policy's `neverPackages`. Every `neverPackages` package still resolves to a dashboard approval. | FR-010, FR-011 |
| **C8** | Each version-and-checksum pair has a `packageRules` entry whose `postUpgradeTasks.commands` is exactly `node scripts/refresh-pin-checksum.mjs <pin>`, with `fileFilters` naming the pin's file. Each such command matches the workflow's `RENOVATE_ALLOWED_COMMANDS`. *(Amended 2026-12, feature 026.)* The guarded and refreshed tool sets are identical: every sha256 constant in the tree (`*_SHA256`, or a `*_PIN` object's `sha256`) has a `CHECKSUM_PAIRS` entry, and every entry's constant is in its file; each violation names the tool. *(Amended 2026-12-24, feature 026 FR-057.)* Each pair's custom manager reads its versions from `github-releases` or `custom.rustup-dist`, never `github-tags` or `crate`. | FR-009; 026 FR-026, SC-010 |
| **C9** | `dependencyDashboard` is the object `{ "enabled": true, "labels": ["status/bot-managed"] }`. The legacy `dependencyDashboard: true` + `dependencyDashboardLabels` pair fails: renovate@44 `--strict` refuses it as a config migration (measured on PR #63). | FR-014, SC-005 |
| **C10** | *(Amended 2026-12, feature 026.)* Every lockstep group in data-model.md is one `groupName`, whose matchers cover every member (for example `matchManagers` lists both `npm` and `custom.regex` for `nx`), and every member's version update **resolves** (rules in order, last match wins) to its own group, so the `pin group` never takes it. Every docker and action `digest`/`pinDigest` update resolves to the `pin group`, never to a version group. The cooling-off holds too: the `*` rule's `minimumReleaseAge` is "3 days", and docker and `github-actions` `pinDigest`/`digest` updates are `timestamp-optional`. | FR-006, FR-007; 026 FR-015 |
| **C11** | No `openwiki/**/*.md` page's `resource` is a file any manager rewrites. | ADR-0002, spec edge case |
| **C12** | *(Added 2026-12, feature 026.)* `renovate.json` and `.forgejo/dependency-automerge-policy.json` agree. Every `groupName` that is not major-only has an eligible entry (branch `renovate/<slug>`) or is never-eligible (all its packages in `neverPackages`). `lockFileMaintenance` is enabled. Every group the policy's `order` names exists. No custom-manager pin whose file is in `neverAutomerge` resolves to an eligible group. | 026 FR-001, FR-015–FR-017 |
| **C13** | *(Added 2026-12, feature 026 Story 11.)* Every base image pinned by tag and digest is served from the digest record, or excluded; see `specs/026-dependency-update-parity/contracts/renovate-config-rules.md`. |

## Shape (abridged; the implementation is authoritative)

```jsonc
{
  "$schema": "https://docs.renovatebot.com/renovate-schema.json",
  "extends": ["config:recommended", "docker:pinDigests", ":semanticCommits"],
  "timezone": "UTC",
  "schedule": ["* 5-6 * * 3"],
  "prHourlyLimit": 4,
  "prConcurrentLimit": 6,
  "labels": ["dependencies"],
  "rebaseWhen": "behind-base-branch",   // ADR-0007; was "conflicted"
  "dependencyDashboard": { "enabled": true, "labels": ["status/bot-managed"] },
  "osvVulnerabilityAlerts": true,
  "vulnerabilityAlerts": { "labels": ["security"], "schedule": [], "minimumReleaseAge": "12 hours" },
  "lockFileMaintenance": { "enabled": true, "schedule": ["* 5-6 * * 3"], "automerge": true },
  "customManagers": [ /* one per row of data-model.md's inventory marked "custom" */ ],
  "packageRules": [ /* cooldown, priorities, groups, holds, approvals, post-upgrade tasks: order is load-bearing */ ]
}
```
