# Contract: the base-image digest record

`scripts/digest-recorder.mjs` writes it, Renovate and the weekly report read it (Story 11, FR-047 to FR-055). Ported
from MCM's feature 121, so the two repositories share one design.

## Where

The branch `renovate-digest-record`, an orphan with no file or commit of `main`'s:

| Path | Content |
| --- | --- |
| `records/<image, each ":" written "/">.json` | one image tag, for example `records/node/26-bookworm.json` |
| `records/_runs.json` | `{runs: [{at, errors: [{image, message}]}]}`, newest first, the last 60 runs |

## A record file

`{image, history, releases}`. Both lists hold entries of this shape:

| Field | Value |
| --- | --- |
| `version` | the stamp: `releaseTimestamp` as 14 digits, `YYYYMMDDHHMMSS`, UTC |
| `digest` | the tag's index digest |
| `releaseTimestamp` | what the cooling-off is measured from: the registry's push time, or first-seen when it gives none (FR-048) |
| `firstSeenAt` | when the recorder first saw it |
| `source` | `registry` (push time), `first-seen`, or `pin` (the stamp the Dockerfile carried) |

- **`history` is append-only** (FR-047). A digest appears once, whatever is pushed again later.
- **`releases` is what Renovate reads.** It is the pinned digest, plus every entry newer than it that the registry still
  serves (FR-049, FR-050). "Newer" is judged by the pinned digest's own recorded time, never by the stamp in the file: a
  tag bump leaves the old tag's stamp behind.

## The pin

The stamp sits on its own line directly above the `FROM` line. Renovate moves both lines together, and the merging
policy's pin-only rule accepts exactly that pair of changes.

```dockerfile
# renovate-matured: 20261219173941
FROM node:26-bookworm@sha256:46b1…
```

## The run

`node scripts/digest-recorder.mjs record [--dry-run]`, in `renovate.yml` before Renovate, with `continue-on-error`.

| Situation | Exit | Written | `ref` output |
| --- | --- | --- | --- |
| recorded, or nothing new | 0 | the changed files and the run log, one commit | the new commit |
| an image could not be read | 1 | the others, and the failure in the run log | the new commit |
| the forge refused the write | 1 | nothing | the verified older commit |
| a recent commit is not the bot's, or the branch cannot be read | 1 | nothing | none |
| `--dry-run` | 0 or 1 | nothing | the verified head, if any |
| bad arguments | 2 | nothing | none |

**Trust (FR-052).** Renovate reads the record at `ref`, never at the branch name, so it can only read a commit the
recorder has checked. With no `ref` its lookup fails, nothing is proposed from the record, and `renovate/verdict` says
so. The author check reads the forge's account for each commit, which a person with write access could imitate; the
branch protection in the runbook closes that.

## Tests

`digest-recorder.test.mjs`, `digest-pins.test.mjs`; rule C13 in `check-renovate-config.test.mjs`; the workflow half in
`renovate-workflow.guard.test.mjs`; the pin-only pair in `automerge-policy.test.mjs`; the report in
`renovate-health.test.mjs`.
