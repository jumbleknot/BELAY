# Data Model: A clean spec from the first look

## Spec state file (`<clone_root>/.pdlc-specs/<Repo>/…` state, existing)

| Field | Change | Meaning |
| --- | --- | --- |
| `scaffold_sha256` | **new, optional** | Lowercase hex SHA-256 of the `spec.md` content `start_spec` wrote. Absent on specs started before 0.2.8: the pane then never masks |

## Pane spec file (in `show_document` and `read_pane_document` results)

`document.files[]`: `{ path, content }` as today, or, for `spec.md` while `sha256(content) === scaffold_sha256`:
`{ path: 'spec.md', content: '', drafting: true }`. Other files are never masked. `revision` is the folder's real
revision, unchanged, so the page reloads as soon as the first draft lands.

## Input line

For a proposal: `**Input**: User description: "Proposal #<n>: <title>"`: one line, no body. `findProposalNumbers`
(`scripts/lib/proposal-marker.mjs`) reads it unchanged.
