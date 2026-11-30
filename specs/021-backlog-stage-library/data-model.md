# Data model: feature 021

- **ForgePort**: `{ getIssue(n) → issue, listComments(n) → comment[] (all pages), listLabels() → {id, name}[],
  comment(n, body), removeLabel(n, id), addLabel(n, id) }`. Every function may throw; the library never catches.
- **StageResult**: `{ status: 'moved' | 'already', from: stage }`.
- **TestCountResult**: `{ posted: number }` | `{ skipped: string }` (the reason, ending without "; nothing posted").
