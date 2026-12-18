# Contract: the auto-merge policy

File: `.forgejo/dependency-automerge-policy.json`. Schema: `scripts/schemas/dependency-automerge-policy.schema.json`
(JSON Schema 2020-12, `additionalProperties: false` at every level). Loader: `scripts/lib/automerge-policy.mjs`
(`loadPolicy`, `policyProblems`, `preCheck`, `eligibility`, `orderIndex`).

## The file at delivery

```json
{
  "$schema": "../scripts/schemas/dependency-automerge-policy.schema.json",
  "version": 1,
  "description": "Which dependency PRs merge without a person (feature 026, ADR-0009). Changed only by a PR a person merges.",
  "accounts": {
    "dependencyBot": "belay-renovate",
    "securityHeal": "belay-renovate",
    "automerge": "belay-automerge",
    "ciDigest": "<owner of CI_DIGEST_TOKEN, confirmed by the owner>"
  },
  "ledgerItem": 0,
  "dashboardItem": 0,
  "routineCap": 5,
  "majors": "never",
  "eligible": [
    { "id": "security",              "branchPattern": "^renovate/.+-vulnerability$", "author": "dependencyBot", "updateTypes": ["patch", "minor"] },
    { "id": "security-heal",         "branch": "security-heal/sca",                  "author": "securityHeal",  "updateTypes": [] },
    { "id": "pin-group",             "branch": "renovate/pin-group",                 "author": "dependencyBot", "updateTypes": ["patch", "minor", "digest", "pinDigest", "pin"] },
    { "id": "node-toolchain",        "branch": "renovate/node-toolchain",            "author": "dependencyBot", "updateTypes": ["patch", "minor"] },
    { "id": "nx",                    "branch": "renovate/nx",                        "author": "dependencyBot", "updateTypes": ["patch", "minor"] },
    { "id": "rust-toolchain",        "branch": "renovate/rust-toolchain",            "author": "dependencyBot", "updateTypes": ["patch", "minor"] },
    { "id": "uv",                    "branch": "renovate/uv",                        "author": "dependencyBot", "updateTypes": ["patch", "minor"] },
    { "id": "patch-and-minor",       "branch": "renovate/patch-and-minor",           "author": "dependencyBot", "updateTypes": ["patch", "minor"] },
    { "id": "lock-file-maintenance", "branch": "renovate/lock-file-maintenance",     "author": "dependencyBot", "updateTypes": ["lockFileMaintenance"] }
  ],
  "order": ["security", "security-heal", "pin-group", "node-toolchain", "nx", "rust-toolchain", "uv", "patch-and-minor", "lock-file-maintenance"],
  "allowedPaths": ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "**/package.json", "**/pnpm-lock.yaml", ".devcontainer/toolchain.Dockerfile", ".specify/init-options.json"],
  "pinOnlyPaths": [".forgejo/workflows/*.yml", "scripts/install-trivy.mjs", "scripts/install-pwsh.mjs", "scripts/sast-scan.mjs", "scripts/sast-prepare.mjs", ".devcontainer/*.Dockerfile"],
  "deletionOnlyPaths": ["security/images/allowlist.yaml"],
  "neverAutomerge": [".forgejo/dependency-automerge-policy.json", "scripts/schemas/**", "renovate.json", "scripts/dependency-automerge.mjs", "scripts/dependency-batch.mjs", "scripts/ci-status.mjs", "scripts/forge-pr.mjs", "scripts/ci-failure-digest.mjs", "scripts/check-renovate-config.mjs", "scripts/security-heal.mjs", "scripts/lib/**", "security/**"],
  "neverPackages": ["github/spec-kit"]
}
```

The branch names, the `security` entry's `branchPattern` included, are confirmed against the first live window.
Renovate derives group branches from `groupName`, and vulnerability branches by its own naming. The controller lists
any bot PR that matches no entry as `unmatched`, so a wrong pattern shows up in the dry run. `ledgerItem`
and `dashboardItem` are filled in when the owner creates the ledger issue. `0` fails `policyProblems()`, so the
controller does nothing until it is set.

## Path rules, applied to the PR's changed files in this order

0. **Any renamed file, or any file changed without a line diff** (binary, mode or rename only), gives `path`.
   Renovate and the heal never rename, and a change with no lines would pass the line rules unjudged.
1. **Any file matching `neverAutomerge`** gives `never-automerge`. A file that also matches `deletionOnlyPaths` is
   exempt here, which is how `security/images/allowlist.yaml` passes, and goes on to rule 3.
2. **A file matching `pinOnlyPaths`**: every added or removed line must be recognised by `pinLineDetectors()`, the
   detectors exported from `check-renovate-config.mjs` and shared with rule C6. A detector matches a pin-shaped
   substring, so that alone is not enough (security review of PR #149): the added and removed lines must also pair
   one for one, and each added line must equal its removed partner once 40- and 64-hex hashes and dotted versions
   are masked (a version is masked after an underscore too, as in `trivy_0.76.2_`). Only a pin's value changes.
   A `*_PIN` block's `asset` line is a pin line when its file name carries a dotted version. Otherwise `pin-only`.
3. **A file matching `deletionOnlyPaths`**: every changed line must be a removal. Otherwise `deletion-only`.
4. **Any other file** must match `allowedPaths`. Otherwise `path`.

**Extra checks for some paths** (`extraRequiredContexts`, amendment 2026-12-18): each rule is `{paths, contexts}`. A PR
touching any of a rule's `paths` must also pass its `contexts`, which are added to branch protection's set for that
PR's verdict and merge (`requiredGlobsFor`). The delivered rule makes `image-scan / sweep (pull_request)` required for
`security/images/allowlist.yaml`, and `policyProblems()` refuses a policy that lets that file change without it.

## Eligibility order

`preCheck()` runs first:

- `draft`
- `author`: `pr.user.login` must be `accounts[entry.author]`
- `footer`: the Renovate generated-by line, or `<!-- security-heal -->` for the heal branch

`eligibility()` follows:

- the path rules above;
- `table`: the update table cannot be parsed (the heal PR has none, and its `updateTypes` is `[]`);
- `major`;
- `never-package`;
- `type`.

## Guards

- **`scripts/__tests__/dependency-automerge-policy.guard.test.mjs`** asserts all of these on the real file:
  - the schema and `policyProblems()` are clean;
  - the account inequalities hold;
  - the self-exclusions are present;
  - the controller's workflow is covered by `pinOnlyPaths` and is not in `neverAutomerge`, so action-pin PRs that
    touch it stay eligible while any non-pin edit to it is refused;
  - `majors` is `"never"`;
  - `order` ends with `lock-file-maintenance`.
- **The same guard** fails if any `renovate.json` rule sets `automerge: true`, which replaces the old C1 boundary
  (FR-005).
