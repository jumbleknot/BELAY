# Data model: feature 020

- **SpecMatch** (`scripts/lib/spec-for-branch.mjs`): `{ folder: string }` | `{ none: true }` | `{ ambiguous: string[] }`.
  `folder` is a folder name under `specs/`, never a path.
- **TitleMarker**: `'partial' | 'full' | 'none'`, from the end of a pull request title (research R2).
- **Partial-merge comment**: body ends with `<!-- pdlc-partial: sha=<40-hex> -->`; one per merge commit per proposal.
- **SetupWarning** (`check_setup` result `warnings[]`): `{ code: 'feature_json_tracked' | 'numbered_branches_unscoped' |
  'branches_unchecked', message: string }`. `warnings` is always present (empty when clean) and never changes `ok`.
