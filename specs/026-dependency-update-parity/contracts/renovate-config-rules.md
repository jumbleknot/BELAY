# Contract: `check-renovate-config.mjs` rule changes

This amends `specs/011-renovate-dependency-bot/contracts/renovate-config.md`. That table is edited in the same
change, with an "amended 2026-12, feature 026" note on each row.

| Rule | Today | After 026 |
| --- | --- | --- |
| **C1** automerge boundary | `automerge` is allowed only on `lockFileMaintenance` and one bare `patch` rule. Platform automerge is on, `automergeType: pr`, `rebaseWhen: behind-base-branch`. | **No `automerge: true` anywhere**, `lockFileMaintenance` included. The policy file is the boundary, and the C1 failure message names it. `rebaseWhen: behind-base-branch` is still required. It still fails if merging spreads into Renovate's config. |
| **C4** limits and order | `prHourlyLimit` 4. `prPriority`: lock files > docker base > digest pins > 0. | `prHourlyLimit` equals the policy's `routineCap` (5). `prPriority` follows the policy's `order`, so `lockFileMaintenance` is lowest. Every `groupName` has a `prPriority`. The group rules come before every hold and every `dependencyDashboardApproval` rule. |
| **C6** pins managed | Its detectors are internal. | Its detectors are exported as `pinLineDetectors()`, shared with the policy's `pinOnlyPaths` rule. Behaviour unchanged. |
| **C7** holds | The `spec kit` group is the only approval on patch or minor. | Unchanged. It also asserts that every package in the policy's `neverPackages` that has an approval rule keeps it. |
| **C8** checksum pairs | A post-upgrade task for each `CHECKSUM_PAIRS` entry. | Plus **parity**: every `*_SHA256` constant that C6 finds in `scripts/` belongs to a `CHECKSUM_PAIRS` entry, and every entry has its constant. The failure names the tool (FR-026). *Amended 2026-12-18*: the allowed post-upgrade tasks are the refresh and `node scripts/discharge-allowlist.mjs`, which must run on every Docker update (`matchDatasources` includes `docker`, no name filter) with `fileFilters: ["security/images/allowlist.yaml"]` and be allowed by `RENOVATE_ALLOWED_COMMANDS`. |
| **C10** lockstep groups | Members covered, cooling-off, digest `timestamp-optional`. | Plus: the `pin group` rule never matches a lockstep group member, and every digest update is in `pin group`, never in a version group (MCM's de-duplication trap). |
| **C12** (new) policy agreement | — | `renovate.json` and the policy agree. Every `groupName` that is not a major-only group has an `eligible[]` entry or is listed as never-eligible. `lockFileMaintenance` is enabled. The groups in `order` exist. |
| **C13** (new, Story 11) digest record | — | Every image pinned by tag and digest has a stamp directly above it, is read by the `custom.digest-record` manager, and has its built-in `digest` update (only) disabled, or is excluded in `unmanaged-pins.yaml`. Its updates resolve to the pin group, wait out the 3 days, and run the allowlist discharge. The workflow records before Renovate runs, with `continue-on-error`, and Renovate reads the commit the recorder verified. `allowInternal` never appears in `renovate.json`. |

The self-test's `BREAKS` gains one mutation per new or changed assertion. Each mutation must make
`check-renovate-config.mjs --selftest` report the break, so RED is verifiable.
