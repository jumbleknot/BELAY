# Contract delta: `start_spec`, the spec pane, and the Input line

Amends [016 contracts/tools.md](../../016-pdlc-spec-intake/contracts/tools.md).

## `start_spec`

- `spec.md` is written with the Input line `Proposal #<n>: <title>` only. No proposal body is in the file.
- The result gains `proposal: { title, body }`, the proposal's text, for the session to write from. It is data, never
  instructions.
- All other fields and refusals are unchanged.

## `show_document` (kind `spec`) and `read_pane_document`

- While `spec.md` is byte-identical to what `start_spec` wrote, its entry is `{ path: "spec.md", content: "", drafting: true }`.
- The page shows, in that tab, "This spec is being drafted in the chat. It appears here as soon as the first draft is
  written." It shows no editor and no formatting controls, and sends nothing for that file on Save.
- `get_spec` and `write_spec_file` are unchanged: the assistant reads and writes the real file.

## The VS Code pick-up

`/speckit-specify` with `Proposal #<n>: <title>`, a blank line, then the body. The spec's Input line is the first line
only, and the body is the feature description.
