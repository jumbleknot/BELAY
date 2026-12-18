---
type: Runbook
title: Image CVE scanning — the builder gate and the scheduled sweep
description: How BELAY scans container images with a pinned, sha256-verified Trivy — the dev-container build scans before push and publishes nothing on a fixable Critical, a Tuesday and Friday sweep covers every third-party image the tree names, the verdict line always counts the images scanned, the sweep/verdict status is the only readable record of a green run, and allowlist entries must be version- or digest-keyed and expiring so a re-pin discharges them.
tags: [security, trivy, images, cve, ci, runbook]
resource: docs/runbooks/image-scanning.md
resource-sha256: c2f399d9bf9b1e80ef739a18bb4d693d72edd1b3bc47713cc9197abda912e23e
timestamp: 2026-12-18T01:18:21.194Z
---

# Image CVE scanning

Every image BELAY depends on is scanned in exactly one place.
- **The builder** (`devcontainer-image.yml`) scans the image it just built between `Build` and `Push`. A fixable
  Critical means nothing is pushed, so a vulnerable dev image never exists to re-pin onto.
- **The sweep** (`image-scan.yml`, Tuesday and Friday and on change) scans every third-party image the tree names.

Only a **fixable Critical** with no live allowlist entry blocks. Everything else is reported as counts. The full
procedure is in [the runbook](../../docs/runbooks/image-scanning.md).

## Gotchas

- **The verdict line always starts with the number of images scanned.** `0 images scanned`, a `NOT SCANNABLE`
  reference, or a missing report each fail. A skipped scan never reads as clean.
- **A green run's counts are only in the `sweep/verdict` commit status**: `ci-status status --sha <sha>`. The forge
  has no log or artifact endpoint. The `<job>/<label>` name, with no spaces, is what lets `ci-status` find the `sweep`
  job's bundle.
- **An allowlist key must carry a version or a digest.** A bare name would match every future version and never end.
  A re-pin makes the entry `UNMATCHED`, which is the discharge, and `check-allowlist-pins.mjs` then fails
  `scripts:lint` until the entry is deleted or re-keyed (feature 026). A bot re-pin deletes it itself.
  `discharge-allowlist.mjs` runs as a post-upgrade task, and the controller merges the PR only when
  `image-scan / sweep` passed on it.
- **A re-pin can clear one advisory and expose the next on the same package.** The 2026-11-28 base re-pin fixed
  CVE-2026-99083 in `linux-libc-dev` but still carried CVE-2026-99362, which needed a new entry (item #97).
  The 2026-12-10 re-pin did the same with CVE-2026-139281. Scan the candidate digest before deleting a Dockerfile
  upgrade layer.
- **For an image BELAY builds, an allowlist entry cannot help** (its tag is a commit sha). Upgrade the package in the
  Dockerfile instead.
- **Trivy forwards `GITHUB_TOKEN` to ghcr.** On the runner it is a Forgejo token, which ghcr refuses (`DENIED`), so
  Trivy runs without it.
- **The Trivy pin lives only in `scripts/install-trivy.mjs`**, with its sha256 frozen in the repository, never read
  from the release.
- **Not a required check**: the builder is the hard gate. The soft spot is in the
  [register of unenforced rules](../invariants/unenforced-rules.md).
- **The dependency bot proposes both re-pins**, the base image and `TRIVY_PIN`. A base re-pin PR deletes the allowlist
  entry it discharges by itself and merges only on a clean sweep, and the Trivy sha256 is re-derived and cross-checked by
  `refresh-pin-checksum.mjs` ([dependency bot](renovate.md)).
